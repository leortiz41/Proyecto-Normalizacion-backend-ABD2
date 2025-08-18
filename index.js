import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import sql from 'mssql'

const app = express()
app.use(cors())
app.use(express.json({ limit: '25mb' }))

const cfg = {
  user: process.env.SQLSERVER_USER || 'DESKTOP-7ML8D7P\SQLSERVER2022',
  password: process.env.SQLSERVER_PASSWORD || '',
  server: process.env.SQLSERVER_SERVER || 'localhost',
  database: process.env.SQLSERVER_DATABASE || 'ProyectoNormalizacion',
options: {
    encrypt: String(process.env.SQLSERVER_ENCRYPT||'false') === 'true',
    trustServerCertificate: String(process.env.SQLSERVER_TRUST_CERT||'true') === 'true'
  },
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 }
}

async function getPool() {
  if (sql.connected) return sql
  return sql.connect(cfg)
}

app.get('/api/health', async (req,res) => {
  try { await getPool(); res.json({ ok:true }) }
  catch (e) { res.status(500).json({ ok:false, error: e.message }) }
})

app.get('/api/tablas', async (req,res) => {
  try {
    const pool = await getPool()
    const result = await pool.request().query("SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE='BASE TABLE' ORDER BY 1,2")
    res.json(result.recordset)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/api/tabla/:nombre', async (req,res) => {
  const top = parseInt(req.query.top||'1000',10)
  const nombre = req.params.nombre
  try {
    const pool = await getPool()
    const safe = nombre.split('.').map(p=>`[${p.replace(/\]/g,'')}]`).join('.')
    const q = `SELECT TOP (${top}) * FROM ${safe}`
    const result = await pool.request().query(q)
    res.json(result.recordset)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

function inferType(values){
  const filtered = values.filter(v => v !== null && v !== undefined && v !== '')
  if (filtered.length === 0) return { type: 'NVARCHAR(255)' }
  const isInt = filtered.every(v => /^-?\d+$/.test(String(v)))
  if (isInt) return { type: 'INT' }
  const isNum = filtered.every(v => /^-?\d+(\.\d+)?$/.test(String(v)))
  if (isNum) return { type: 'DECIMAL(18,4)' }
  const isDate = filtered.every(v => !isNaN(Date.parse(v)))
  if (isDate) return { type: 'DATETIME2' }
  const maxLen = Math.min(255, Math.max(...filtered.map(v => String(v).length)))
  return { type: `NVARCHAR(${Math.max(50, maxLen)})` }
}

function bracket(name){
  return name.split('.').map(p=>`[${p.replace(/\]/g,'')}]`).join('.')
}

async function createTable(pool, schema, tableName, rows){
  if (!rows || rows.length===0) return
  const columns = Object.keys(rows[0])
  const colDefs = columns.map(col => {
    const values = rows.map(r => r[col])
    const t = inferType(values).type
    return `${bracket(col)} ${t}`
  }).join(', ')
  const fullName = schema ? `${bracket(schema)}.${bracket(tableName)}` : bracket(tableName)
  const createSql = `CREATE TABLE ${fullName} (${colDefs});`
  await pool.request().query(createSql)
}

async function tableExists(pool, schema, tableName){
  const q = `SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=@s AND TABLE_NAME=@t`
  const r = await pool.request().input('s', sql.NVarChar, schema||'dbo').input('t', sql.NVarChar, tableName).query(q)
  return r.recordset.length>0
}

async function modifyExisting(pool, schema, tableName, mode){
  const fullName = schema ? `${bracket(schema)}.${bracket(tableName)}` : bracket(tableName)
  if (mode==='truncate'){
    await pool.request().query(`TRUNCATE TABLE ${fullName}`)
  } else if (mode==='drop'){
    await pool.request().query(`DROP TABLE ${fullName}`)
  } else {
    // skip
  }
}

async function insertRows(pool, schema, tableName, rows){
  if (!rows || rows.length===0) return
  const columns = Object.keys(rows[0])
  const fullName = schema ? `${bracket(schema)}.${bracket(tableName)}` : bracket(tableName)
  const placeholders = '(' + columns.map((_,i)=>'@p'+i).join(',') + ')'
  const insertSql = `INSERT INTO ${fullName} (${columns.map(c=>bracket(c)).join(',')}) VALUES ${placeholders}`
  for (const row of rows){
    const req = pool.request()
    columns.forEach((c,i)=>{
      const v = row[c]
      req.input('p'+i, sql.NVarChar(sql.MAX), v === undefined ? null : String(v))
    })
    await req.query(insertSql)
  }
}

app.post('/api/upload', async (req,res) => {
  const { schema='dbo', ifExists='skip', tables } = req.body || {}
  if (!tables || typeof tables !== 'object') return res.status(400).json({ error:'Body debe incluir { tables: { name: rows[] } }' })
  try {
    const pool = await getPool()
    const report = []
    for (const [name, rows] of Object.entries(tables)){
      const exists = await tableExists(pool, schema, name)
      if (exists){
        if (ifExists==='drop' || ifExists==='truncate'){
          await modifyExisting(pool, schema, name, ifExists)
        } else if (ifExists==='skip'){
          report.push({ table:name, status:'skipped (exists)' })
          continue
        }
      }
      if (!exists || ifExists==='drop'){
        await createTable(pool, schema, name, rows)
      }
      await insertRows(pool, schema, name, rows)
      report.push({ table:name, status:'ok', rows: rows.length })
    }
    res.json({ ok:true, report })
  } catch (e) { res.status(500).json({ ok:false, error: e.message }) }
})

const port = parseInt(process.env.PORT||'4000',10)
app.listen(port, () => console.log(`Backend SQL Server listo en http://localhost:${port}`))
