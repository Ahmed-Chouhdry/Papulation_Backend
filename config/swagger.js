const swaggerJsDoc = require('swagger-jsdoc');

const swaggerOptions = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Population API",
      version: "1.0.0",
      description: "Population Management + Authentication APIs"
    },
    servers: [
      { url: "http://localhost:3000" }
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT"
        }
      },
      schemas: {
        Signup: {
          type: "object",
          properties: {
            username: { type: "string" },
            email: { type: "string" },
            password: { type: "string" }
          },
          required: ["username", "email", "password"]
        },
        VerifyOTP: {
          type: "object",
          properties: {
            tempUserId: { type: "integer" },
            otp: { type: "string" }
          },
          required: ["tempUserId", "otp"]
        },
        Login: {
          type: "object",
          properties: {
            email: { type: "string" },
            password: { type: "string" }
          },
          required: ["email", "password"]
        },
        House: {
          type: "object",
          properties: {
            house_no: { type: "string" },
            household_name: { type: "string" },
            mobile_number: { type: "string" },
            area: { type: "string" },
            total_members: { type: "integer" }
          },
          required: ["house_no", "household_name"]
        },
        Member: {
          type: "object",
          properties: {
            house_id: { type: "integer" },
            name: { type: "string" },
            gender: { type: "string" },
            relation: { type: "string" },
            date_of_birth: { type: "string", format: "date" }
          },
          required: ["house_id", "name"]
        }
      }
    }
  },
  apis: ["./routes/*.js"]
};

const swaggerDocs = swaggerJsDoc(swaggerOptions);

module.exports = swaggerDocs;
