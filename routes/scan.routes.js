const router = require('express').Router();
const Tesseract = require('tesseract.js');
const crypto = require('crypto');
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const upload = require('../middleware/upload');

const scanSessions = new Map();
const SESSION_TTL_MS = 30 * 60 * 1000;
let documentsTableEnsured = false;

function nowIso() {
  return new Date().toISOString();
}

function normalizeGender(value) {
  if (!value) return 'Male';
  const lower = String(value).toLowerCase();
  if (lower.includes('female')) return 'Female';
  return 'Male';
}

function normalizeStatus(value) {
  if (!value) return 'Unmarried';
  const lower = String(value).toLowerCase();
  return lower.includes('married') ? 'Married' : 'Unmarried';
}

function normalizeCnic(value) {
  if (!value) return null;
  const clean = String(value).trim();
  const digits = clean.replace(/\D/g, '');
  if (digits.length === 13) {
    return `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
  }
  return clean;
}

function calculateAge(dateOfBirth) {
  if (!dateOfBirth) return 0;
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) return 0;

  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;
  return age < 0 ? 0 : age;
}

function isCnicRequired(memberAge) {
  if (memberAge === null || memberAge === undefined) return true;
  return Number(memberAge) > 1;
}

function toRelativeUploadPath(filePath) {
  return String(filePath || '').replace(/\\/g, '/');
}

function extractHouseData(text) {
  return {
    house_no: text.match(/H[-\s]?\d+/i)?.[0]?.replace(/\s/g, '') || null,
    household_name: text.match(/(?:Head|Name)[:\-]\s*([^\n]+)/i)?.[1]?.trim() || null,
    mobile_number: text.match(/03\d{9}/)?.[0] || null
  };
}

function extractMemberData(text) {
  const cnicMatch = text.match(/\b\d{5}-?\d{7}-?\d\b/);
  const dobMatch = text.match(/(?:DOB|Date of Birth)[:\-]?\s*(\d{2}[\/-]\d{2}[\/-]\d{4})/i);

  return {
    name: text.match(/(?:Name)[:\-]\s*([^\n]+)/i)?.[1]?.trim() || null,
    cnic: normalizeCnic(cnicMatch ? cnicMatch[0] : null),
    relation: text.match(/(?:Relation)[:\-]\s*([^\n]+)/i)?.[1]?.trim() || 'Family Member',
    gender: normalizeGender(text.match(/\b(Male|Female)\b/i)?.[1]),
    date_of_birth: dobMatch ? dobMatch[1].replace(/\//g, '-') : null,
    status: normalizeStatus(text.match(/\b(Married|Unmarried)\b/i)?.[1])
  };
}

function createEmptyDraft(userId) {
  const sessionId = crypto.randomUUID();
  const now = Date.now();

  const draft = {
    id: sessionId,
    userId,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    expiresAt: now + SESSION_TTL_MS,
    house: {
      house_no: null,
      household_name: null,
      mobile_number: null,
      area: null,
      head_document_path: null
    },
    members: []
  };

  scanSessions.set(sessionId, draft);
  return draft;
}

function getSessionOrNull(sessionId, userId) {
  const session = scanSessions.get(sessionId);
  if (!session) return null;
  if (session.userId !== userId) return null;
  if (Date.now() > session.expiresAt) {
    scanSessions.delete(sessionId);
    return null;
  }
  return session;
}

function touchSession(session) {
  session.updatedAt = nowIso();
  session.expiresAt = Date.now() + SESSION_TTL_MS;
}

async function runUpload(req, res) {
  return new Promise((resolve, reject) => {
    upload.any()(req, res, (err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}

async function ensureUniqueHouseNoTx(conn, userId, baseHouseNo) {
  const normalizedBase = (baseHouseNo || `SCAN-${Date.now()}`).trim().replace(/\s+/g, '');
  let candidate = normalizedBase;
  let suffix = 1;

  while (true) {
    const [rows] = await conn.execute(
      'SELECT house_id FROM houses WHERE user_id = ? AND house_no = ? LIMIT 1',
      [userId, candidate]
    );
    if (!rows.length) return candidate;
    suffix += 1;
    candidate = `${normalizedBase}-${suffix}`;
  }
}

async function ensureDocumentsTable() {
  if (documentsTableEnsured) return;

  await db.execute(`
    CREATE TABLE IF NOT EXISTS scanned_documents (
      id INT AUTO_INCREMENT PRIMARY KEY,
      house_id INT NOT NULL,
      member_id INT NULL,
      doc_type VARCHAR(50) NOT NULL,
      file_path VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  documentsTableEnsured = true;
}

async function saveDraftToDatabase(session) {
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();
    await ensureDocumentsTable();

    const houseNo = await ensureUniqueHouseNoTx(conn, session.userId, session.house.house_no);
    const householdName = session.house.household_name || 'Unknown';
    const mobile = session.house.mobile_number || null;
    const area = session.house.area || null;
    const totalMembers = session.members.length;

    const [houseInsert] = await conn.execute(
      'INSERT INTO houses (user_id, house_no, household_name, mobile_number, area, total_members) VALUES (?, ?, ?, ?, ?, ?)',
      [session.userId, houseNo, householdName, mobile, area, totalMembers]
    );

    const houseId = houseInsert.insertId;

    if (session.house.head_document_path) {
      await conn.execute(
        'INSERT INTO scanned_documents (house_id, member_id, doc_type, file_path) VALUES (?, NULL, ?, ?)',
        [houseId, 'house_head', session.house.head_document_path]
      );
    }

    const savedMembers = [];

    for (const member of session.members) {
      const cnic = normalizeCnic(member.cnic);
      const age = calculateAge(member.date_of_birth);

      if (!member.name) {
        throw new Error('Each member must have a name before final save');
      }

      if (isCnicRequired(age) && !cnic) {
        throw new Error('CNIC is required for members older than 1 year before final save');
      }

      const [memberInsert] = await conn.execute(
        `INSERT INTO members
         (house_id, name, husband_name, wife_name, age, cnic, relation, gender, status, date_of_birth, father_name, mother_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          houseId,
          member.name,
          member.husband_name || null,
          member.wife_name || null,
          age,
          cnic || null,
          member.relation || 'Family Member',
          normalizeGender(member.gender),
          normalizeStatus(member.status),
          member.date_of_birth || null,
          member.father_name || null,
          member.mother_name || null
        ]
      );

      savedMembers.push({ id: memberInsert.insertId, name: member.name, cnic });

      if (member.document_path) {
        await conn.execute(
          'INSERT INTO scanned_documents (house_id, member_id, doc_type, file_path) VALUES (?, ?, ?, ?)',
          [houseId, memberInsert.insertId, member.document_type || 'member_id_card', member.document_path]
        );
      }
    }

    await conn.commit();
    return { house_id: houseId, house_no: houseNo, saved_members: savedMembers };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [id, session] of scanSessions.entries()) {
    if (now > session.expiresAt) {
      scanSessions.delete(id);
    }
  }
}, 5 * 60 * 1000).unref();

// Backward compatible quick scan: creates house directly
router.post('/', authenticateToken, async (req, res) => {
  let uploadedFile = null;

  try {
    await runUpload(req, res);
    uploadedFile = req.files && req.files.length ? req.files[0] : null;

    if (!uploadedFile) {
      return res.status(400).json({ message: 'Image file is required' });
    }

    const { data } = await Tesseract.recognize(uploadedFile.path, 'eng');
    const extracted = extractHouseData(data.text || '');
    const session = createEmptyDraft(req.user.id);

    session.house.house_no = extracted.house_no;
    session.house.household_name = extracted.household_name;
    session.house.mobile_number = extracted.mobile_number;
    session.house.head_document_path = toRelativeUploadPath(uploadedFile.path);

    const saved = await saveDraftToDatabase(session);
    scanSessions.delete(session.id);

    res.json({
      message: 'Scan successful',
      house: {
        house_id: saved.house_id,
        house_no: saved.house_no,
        household_name: session.house.household_name || 'Unknown',
        mobile_number: session.house.mobile_number,
        total_members: 0
      }
    });
  } catch (err) {
    console.error('Quick Scan Error:', err);

    if (err.name === 'MulterError') {
      return res.status(400).json({ message: 'Invalid upload request', error: err.message });
    }

    if (err.code === 'ER_DUP_ENTRY' && String(err.sqlMessage || '').includes('members.cnic')) {
      return res.status(409).json({ message: 'CNIC already exists' });
    }

    res.status(500).json({ message: 'Scan failed', error: err.message });
  }
});

// Create a draft session before camera/file scans
router.post('/session', authenticateToken, async (req, res) => {
  const draft = createEmptyDraft(req.user.id);
  res.json({
    message: 'Scan session created',
    sessionId: draft.id,
    expiresInMinutes: 30,
    draft
  });
});

router.get('/session/:sessionId', authenticateToken, async (req, res) => {
  const session = getSessionOrNull(req.params.sessionId, req.user.id);
  if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });
  touchSession(session);
  res.json({ draft: session });
});

// Scan house-head document image and auto-fill house data
router.post('/session/:sessionId/house-head', authenticateToken, async (req, res) => {
  try {
    const session = getSessionOrNull(req.params.sessionId, req.user.id);
    if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });

    await runUpload(req, res);
    const uploadedFile = req.files && req.files.length ? req.files[0] : null;
    if (!uploadedFile) return res.status(400).json({ message: 'Image file is required' });

    const { data } = await Tesseract.recognize(uploadedFile.path, 'eng');
    const extracted = extractHouseData(data.text || '');

    session.house.house_no = extracted.house_no || session.house.house_no;
    session.house.household_name = extracted.household_name || session.house.household_name;
    session.house.mobile_number = extracted.mobile_number || session.house.mobile_number;
    session.house.head_document_path = toRelativeUploadPath(uploadedFile.path);
    touchSession(session);

    res.json({
      message: 'House head scanned',
      extracted,
      draft: session
    });
  } catch (err) {
    console.error('House Head Scan Error:', err);
    if (err.name === 'MulterError') {
      return res.status(400).json({ message: 'Invalid upload request', error: err.message });
    }
    res.status(500).json({ message: 'House head scan failed', error: err.message });
  }
});

// Manual edit for house draft fields before final save
router.put('/session/:sessionId/house', authenticateToken, async (req, res) => {
  const session = getSessionOrNull(req.params.sessionId, req.user.id);
  if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });

  const { house_no, household_name, mobile_number, area } = req.body;

  if (house_no !== undefined) session.house.house_no = String(house_no || '').trim() || null;
  if (household_name !== undefined) session.house.household_name = String(household_name || '').trim() || null;
  if (mobile_number !== undefined) session.house.mobile_number = String(mobile_number || '').trim() || null;
  if (area !== undefined) session.house.area = String(area || '').trim() || null;

  touchSession(session);
  res.json({ message: 'House draft updated', draft: session });
});

// Scan each member ID card / B-form and add in draft list
router.post('/session/:sessionId/member-scan', authenticateToken, async (req, res) => {
  try {
    const session = getSessionOrNull(req.params.sessionId, req.user.id);
    if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });

    await runUpload(req, res);
    const uploadedFile = req.files && req.files.length ? req.files[0] : null;
    if (!uploadedFile) return res.status(400).json({ message: 'Image file is required' });

    const { data } = await Tesseract.recognize(uploadedFile.path, 'eng');
    const extracted = extractMemberData(data.text || '');

    const memberDraft = {
      draft_id: crypto.randomUUID(),
      name: extracted.name,
      husband_name: null,
      wife_name: null,
      relation: extracted.relation,
      gender: extracted.gender,
      cnic: extracted.cnic,
      father_name: null,
      mother_name: null,
      date_of_birth: extracted.date_of_birth,
      status: extracted.status,
      document_type: req.body.document_type || 'member_id_card',
      document_path: toRelativeUploadPath(uploadedFile.path)
    };

    session.members.push(memberDraft);
    touchSession(session);

    res.json({ message: 'Member scanned and added to draft', member: memberDraft, draft: session });
  } catch (err) {
    console.error('Member Scan Error:', err);
    if (err.name === 'MulterError') {
      return res.status(400).json({ message: 'Invalid upload request', error: err.message });
    }
    res.status(500).json({ message: 'Member scan failed', error: err.message });
  }
});

// Add member manually in draft when OCR is incomplete
router.post('/session/:sessionId/member', authenticateToken, async (req, res) => {
  const session = getSessionOrNull(req.params.sessionId, req.user.id);
  if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });

  const memberDraft = {
    draft_id: crypto.randomUUID(),
    name: req.body.name || null,
    husband_name: req.body.husband_name || null,
    wife_name: req.body.wife_name || null,
    relation: req.body.relation || 'Family Member',
    gender: normalizeGender(req.body.gender),
    cnic: normalizeCnic(req.body.cnic),
    father_name: req.body.father_name || null,
    mother_name: req.body.mother_name || null,
    date_of_birth: req.body.date_of_birth || null,
    status: normalizeStatus(req.body.status),
    document_type: req.body.document_type || 'member_id_card',
    document_path: req.body.document_path || null
  };

  session.members.push(memberDraft);
  touchSession(session);
  res.json({ message: 'Member added to draft', member: memberDraft, draft: session });
});

router.put('/session/:sessionId/member/:draftId', authenticateToken, async (req, res) => {
  const session = getSessionOrNull(req.params.sessionId, req.user.id);
  if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });

  const index = session.members.findIndex((m) => m.draft_id === req.params.draftId);
  if (index === -1) return res.status(404).json({ message: 'Member draft not found' });

  const current = session.members[index];
  session.members[index] = {
    ...current,
    ...req.body,
    cnic: req.body.cnic !== undefined ? normalizeCnic(req.body.cnic) : current.cnic,
    gender: req.body.gender !== undefined ? normalizeGender(req.body.gender) : current.gender,
    status: req.body.status !== undefined ? normalizeStatus(req.body.status) : current.status
  };

  touchSession(session);
  res.json({ message: 'Member draft updated', member: session.members[index], draft: session });
});

router.delete('/session/:sessionId/member/:draftId', authenticateToken, async (req, res) => {
  const session = getSessionOrNull(req.params.sessionId, req.user.id);
  if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });

  const initialCount = session.members.length;
  session.members = session.members.filter((m) => m.draft_id !== req.params.draftId);

  if (session.members.length === initialCount) {
    return res.status(404).json({ message: 'Member draft not found' });
  }

  touchSession(session);
  res.json({ message: 'Member removed from draft', draft: session });
});

// Final save: insert house + members + document image records in one transaction
router.post('/session/:sessionId/save', authenticateToken, async (req, res) => {
  try {
    const session = getSessionOrNull(req.params.sessionId, req.user.id);
    if (!session) return res.status(404).json({ message: 'Scan session not found or expired' });

    const saved = await saveDraftToDatabase(session);
    scanSessions.delete(session.id);

    res.json({
      message: 'House and members saved successfully',
      house_id: saved.house_id,
      house_no: saved.house_no,
      total_members: saved.saved_members.length,
      members: saved.saved_members
    });
  } catch (err) {
    console.error('Draft Save Error:', err);

    if (err.code === 'ER_DUP_ENTRY' && String(err.sqlMessage || '').includes('members.cnic')) {
      return res.status(409).json({ message: 'CNIC already exists. Please edit duplicate member CNIC before saving.' });
    }

    if (err.code === 'ER_DUP_ENTRY' && String(err.sqlMessage || '').includes('houses.house_no')) {
      return res.status(409).json({ message: 'House number already exists. Please edit house number before saving.' });
    }

    if (err.message && err.message.includes('Each member must have name and CNIC')) {
      return res.status(400).json({ message: err.message });
    }

    if (err.message && err.message.includes('Each member must have a name')) {
      return res.status(400).json({ message: err.message });
    }

    if (err.message && err.message.includes('CNIC is required for members older than 1 year')) {
      return res.status(400).json({ message: err.message });
    }

    res.status(500).json({ message: 'Failed to save scan draft', error: err.message });
  }
});

module.exports = router;
