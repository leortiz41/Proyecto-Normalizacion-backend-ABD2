# normalizacion-backend-sqlserver

## Pasos
1) `npm install`
2) Copia `.env.example` a `.env` y ajusta credenciales de SQL Server
3) `npm start`
4) Endpoints:
   - GET /api/health
   - GET /api/tablas
   - GET /api/tabla/:nombre?top=1000
   - POST /api/upload  (body: { schema, ifExists, tables })
