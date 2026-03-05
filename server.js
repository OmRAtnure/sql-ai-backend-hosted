import express from "express";
import axios from "axios";
import { Pool } from "pg";
import cors from "cors";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import  authenticate  from "./middleware/authMiddleware.js";
import bcrypt from "bcrypt";
import Groq from "groq-sdk";

dotenv.config();
const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY
});

const app = express();

app.use(express.json());
app.use(cors());

// PostgreSQL connection
dotenv.config();

// const pool = new Pool({
//   user: process.env.DB_USER,
//   host: process.env.DB_HOST,
//   database: process.env.DB_NAME,
//   password: process.env.DB_PASSWORD,
//   port: process.env.DB_PORT,
// });

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
  ssl: {
    rejectUnauthorized: false
  }
});
// set schema immediately
await pool.query("SET search_path TO public");
const JWT_SECRET = process.env.JWT_SECRET;

async function getDatabaseSchema(schemaName) {
  const result = await pool.query(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = '${schemaName}'
    ORDER BY table_name, ordinal_position;
  `);

  const rows = result.rows;

  const grouped = {};

  rows.forEach(row => {
    if (!grouped[row.table_name]) {
      grouped[row.table_name] = [];
    }

    grouped[row.table_name].push(
      `${row.column_name} ${row.data_type}`
    );
  });

  let schemaString = "";

  for (const table in grouped) {
    schemaString += `${table}(${grouped[table].join(", ")})\n`;
  }

  return schemaString.trim();
}

// Function to call local Ollama
// async function generateSQL(userInput, schemaName) {
//   const schema = await getDatabaseSchema(schemaName);
//   console.log("Database Schema:\n", schema);
//   const response = await axios.post(
//     "http://localhost:11434/api/generate",
//     {
//       model: "llama3:latest",
//       formats: ["json"],
//       prompt: `
// You are a PostgreSQL query engine.

// Your job is to convert English instructions into VALID PostgreSQL SQL.

// You MUST return ONLY valid JSON.
// Do NOT return markdown.
// Do NOT explain anything outside JSON.

// -------------------------------------
// DATABASE SCHEMA:
// ${schema}

// -------------------------------------
// ALLOWED OPERATIONS:
// - CREATE TABLE
// - INSERT INTO
// - SELECT
// - UPDATE
// - DELETE
// - DROP TABLE

// -------------------------------------
// STRICT RULES:

// 1. If the request is incomplete (e.g., CREATE TABLE without columns),
//    return:

// {
//   "runnable": false,
//   "message": "Explain what information is missing."
// }

// 2. If columns are mentioned but no data types are provided,
//    intelligently assign appropriate PostgreSQL data types:
//    - id → INT
//    - name → TEXT
//    - marks → INT
//    - date → DATE
//    - price → NUMERIC

// 3. Do NOT invent columns that are not mentioned or not in schema.

// 4. Do NOT generate:
//    - DROP DATABASE
//    - ALTER SYSTEM
//    - GRANT
//    - REVOKE

// 5. If referencing an existing table, use only columns that exist in schema.

// 6. Always generate complete SQL statements ending with semicolon.

// 7.Interprate what doe user want do properly and genearte query acording to their intent.

// -------------------------------------

// If request is valid, return:

// {
//   "runnable": true,
//   "sql": "VALID POSTGRESQL SQL HERE"
// }

// -------------------------------------

// User Input:
// ${userInput}
// `,
//       stream: false,
//     }
//   );

//   let raw = response.data.response.trim();

//   // Extract JSON between first { and last }
// const firstBrace = raw.indexOf("{");
// const lastBrace = raw.lastIndexOf("}");

// if (firstBrace !== -1 && lastBrace !== -1) {
//   raw = raw.substring(firstBrace, lastBrace + 1);
// }

//   try {
//     return JSON.parse(raw);
//   } catch (err) {
//     console.error("JSON Parse Error:", raw);
//     return {
//       runnable: false,
//       message: "AI returned invalid JSON format."
//     };
//   }
// }



// app.post("/query", async (req, res) => {
//   const { text } = req.body;
//   console.log("Received query request:", text);
//   const result = await generateSQL(text);

//   if (!result.runnable) {
//     return res.json({
//       message: result.message
//     });
//   }

//   const sql = result.sql;
//   const dbResult = await pool.query(sql);
//   console.log("Executed SQL:", sql);
//   return res.json({
//     generatedSQL: sql,
//     data: dbResult.rows || [],
//     message: "Query executed successfully"
//   });
// });

async function generateSQL(userInput, schemaName) {
  const schema = await getDatabaseSchema(schemaName);
  console.log("Database Schema:\n", schema);

  const response = await groq.chat.completions.create({
    model: "llama-3.3-70b-versatile",
    // model: "qwen/qwen3-32b",
    temperature: 0,
    messages: [
      {
        role: "user",
        content: `
You are a PostgreSQL query engine.

Your job is to convert English instructions into VALID PostgreSQL SQL.

You MUST return ONLY valid JSON.
Do NOT return markdown.
Do NOT explain anything outside JSON.

-------------------------------------
DATABASE SCHEMA:
${schema}

-------------------------------------
ALLOWED OPERATIONS:
- CREATE TABLE
- INSERT INTO
- SELECT
- UPDATE
- DELETE
- DROP TABLE

-------------------------------------
STRICT RULES:

1. If the request is incomplete (e.g., CREATE TABLE without columns),
   return:

{
  "runnable": false,
  "message": "Explain what information is missing."
}

2. If columns are mentioned but no data types are provided,
   intelligently assign appropriate PostgreSQL data types:
   - id → INT
   - name → TEXT
   - marks → INT
   - date → DATE
   - price → NUMERIC

3. Do NOT invent columns that are not mentioned or not in schema.

4. Do NOT generate:
   - DROP DATABASE
   - ALTER SYSTEM
   - GRANT
   - REVOKE

5. If referencing an existing table, use only columns that exist in schema.

6. Always generate complete SQL statements ending with semicolon.

7.Interprate what doe user want do properly and genearte query acording to their intent.

8.Use proper key where every necessery as primary key while creating table and foreign key while referencing another table.

9.When generating column names for CREATE TABLE:
   - Correct spelling mistakes in column names.
   - Do NOT use spaces in column names.
   - Convert column names to lowercase.
   - Replace spaces with underscores (_).
   - Example:
       "Student Name" → student_name
       "Phone Number" → phone_number
       "Adress" → address


-------------------------------------

If request is valid, return:

{
  "runnable": true,
  "sql": "VALID POSTGRESQL SQL HERE"
}

-------------------------------------

User Input:
${userInput}
`
      }
    ]
  });

  let raw = response.choices[0].message.content.trim();

  // Extract JSON between first { and last }
  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");

  if (firstBrace !== -1 && lastBrace !== -1) {
    raw = raw.substring(firstBrace, lastBrace + 1);
  }

  try {
    return JSON.parse(raw);
  } catch (err) {
    console.error("JSON Parse Error:", raw);
    return {
      runnable: false,
      message: "AI returned invalid JSON format."
    };
  }
}

app.post("/query", authenticate, async (req, res) => {
  const userSchema = req.user.schema;
  try {
    const { text } = req.body;
    console.log("Received query request:", text);
    
    const result = await generateSQL(text, userSchema);
    
    // If AI says not runnable
    if (!result.runnable) {
      return res.json({
        message: result.message,
        schemaChanged: false
      });
    }
    
    const sql = result.sql;
    console.log("Generated SQL:", sql);
    await pool.query(`SET search_path TO ${userSchema}`);
    const dbResult = await pool.query(sql);
    console.log("Executed SQL:", sql);

    //Detect schema changes
    const lowerSQL = sql.toLowerCase().trim();

    const schemaChanged =
      lowerSQL.startsWith("create table") ||
      lowerSQL.startsWith("drop table") ||
      lowerSQL.startsWith("alter table");

    return res.json({
      generatedSQL: sql,
      runnable: true,
      data: dbResult.rows || [],
      message: "Query executed successfully",
      schemaChanged
    });

  } catch (err) {
    console.error("QUERY ERROR:", err);

    res.status(500).json({
      error: err.message || "Internal server error",
      schemaChanged: false
    });
  }
});

app.post("/execute", authenticate, async (req, res) => {
  await pool.query(`SET search_path TO ${req.user.schema}`);
  const sql = req.body.query;
  console.log("Received execute request:", sql);

  try {
    const result = await pool.query(sql);

    // Detect schema change
    const lowerSQL = sql.toLowerCase().trim();
    const schemaChanged =
      lowerSQL.startsWith("create table") ||
      lowerSQL.startsWith("drop table");

    res.json({
      data: result.rows || [],
      message: "Query executed successfully",
      schemaChanged
    });

  } catch (err) {
    console.error("Error executing SQL:", err);
    res.status(500).json({
      error: err.message
    });
  }
});

app.get("/test-db", async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM students;");
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).send("DB error");
  }
});

app.get("/", (req, res) => {
  res.send("Server is working");
});

app.get("/schema", authenticate, async (req, res) => {
  console.log("Fetching schema for user:", req.user);
  await pool.query(`SET search_path TO ${req.user.schema}`);
  try {
    const result = await pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = '${req.user.schema}'
      ORDER BY table_name;
    `);
      console.log("Schema query result:", result.rows);
    res.json(result.rows);
  } catch (err) {
    console.error("Schema error:", err);
    res.status(500).json({ error: "Failed to fetch schema" });
  }
});




app.post("/register", async (req, res) => {
  const { username, password } = req.body;

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    const result = await pool.query(
      "INSERT INTO users (username, password, schema_name) VALUES ($1, $2, $3) RETURNING id",
      [username, hashedPassword, "temp"]
    );

    const userId = result.rows[0].id;
    const schemaName = `user_${userId}`;

    await pool.query(`CREATE SCHEMA ${schemaName}`);

    await pool.query(
      "UPDATE users SET schema_name = $1 WHERE id = $2",
      [schemaName, userId]
    );

    const token = jwt.sign(
      {
        user_id: userId,
        username,
        schema: schemaName,
      },
      JWT_SECRET,
      { expiresIn: "1h" }
    );

    res.json({ token });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Registration failed" });
  }
});


app.post("/login", async (req, res) => {
  const { username, password } = req.body;

  try {
    const result = await pool.query(
      "SELECT * FROM users WHERE username = $1",
      [username]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ message: "User not found" });
    }

    const user = result.rows[0];

    const validPassword = await bcrypt.compare(password, user.password);

    if (!validPassword) {
      return res.status(400).json({ message: "Invalid password" });
    }

    const token = jwt.sign(
      {
        user_id: user.id,
        username,
        schema: user.schema_name,
      },
      JWT_SECRET,
      { expiresIn: "1h" }
    );

    res.json({ token });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Login failed" });
  }
});






const PORT = process.env.PORT ||  3000;

app.listen(PORT, () => {
  console.log(`Server running on ${PORT}`);
});


