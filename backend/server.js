
require('dotenv').config()

const express = require('express')
const cors = require('cors')
const { Pool } = require('pg')
const bcrypt = require('bcrypt')
const session = require('express-session')
const PgSession = require('connect-pg-simple')(session)

const app = express()
const PORT = process.env.PORT || 3000
const esProduccion = process.env.NODE_ENV === 'production'

// =====================================================
// CONFIGURACION DEL SERVIDOR
// =====================================================

if (esProduccion) {
  app.set('trust proxy', 1)
}

app.use(cors({
  origin: [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'https://libreria-cristiana-web.onrender.com'
  ],
  credentials: true
}))

app.use(express.json({ limit: '20kb' }))

// =====================================================
// CONEXION A POSTGRESQL LOCAL O NEON
// =====================================================

const pool = new Pool(
  process.env.DATABASE_URL
    ? {
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: true }
      }
    : {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD
      }
)

// =====================================================
// CONFIGURACION DE SESIONES
// =====================================================

if (
  !process.env.SESSION_SECRET ||
  process.env.SESSION_SECRET.length < 64
) {
  throw new Error(
    'SESSION_SECRET debe tener al menos 64 caracteres'
  )
}

app.use(session({
  store: new PgSession({
    pool,
    tableName: 'sesiones',
    createTableIfMissing: true
  }),
  name: 'libreria.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: esProduccion,
    sameSite: esProduccion ? 'none' : 'lax',
    maxAge: 2 * 60 * 60 * 1000
  }
}))

// =====================================================
// VERIFICAR ADMINISTRADOR
// =====================================================

async function verificarAdministrador(req, res, next) {
  try {
    const id = req.session?.administrador?.id_usuario

    if (!Number.isSafeInteger(id)) {
      return res.status(401).json({
        mensaje: 'Debes iniciar sesion como administrador'
      })
    }

    const resultado = await pool.query(
      `SELECT id_usuario, nombre, correo, rol, activo
       FROM public.usuarios
       WHERE id_usuario = $1`,
      [id]
    )

    const usuario = resultado.rows[0]

    if (
      !usuario ||
      !usuario.activo ||
      usuario.rol !== 'administrador'
    ) {
      return res.status(403).json({
        mensaje: 'Acceso no autorizado'
      })
    }

    req.administrador = usuario

    next()

  } catch (error) {
    console.error(
      'Error al verificar administrador:',
      error.message
    )

    res.status(500).json({
      mensaje: 'No se pudo verificar la sesion'
    })
  }
}

// =====================================================
// COMPROBAR FUNCIONAMIENTO DEL SERVIDOR
// =====================================================

app.get('/', (req, res) => {
  res.json({
    mensaje: 'Servidor de Libreria Cristiana funcionando correctamente'
  })
})

// =====================================================
// INICIAR SESION DEL ADMINISTRADOR
// =====================================================

app.post('/api/admin/login', async (req, res) => {
  try {
    const { correo, password } = req.body || {}

    if (
      typeof correo !== 'string' ||
      typeof password !== 'string' ||
      !correo.trim() ||
      !password
    ) {
      return res.status(400).json({
        mensaje: 'Debes ingresar correo y contraseña'
      })
    }

    if (
      correo.length > 150 ||
      password.length > 128
    ) {
      return res.status(400).json({
        mensaje: 'Datos de inicio de sesion invalidos'
      })
    }

    const resultado = await pool.query(
      `SELECT
         id_usuario,
         nombre,
         correo,
         password_hash,
         rol,
         activo
       FROM public.usuarios
       WHERE LOWER(correo) = LOWER($1)
       LIMIT 1`,
      [correo.trim()]
    )

    if (resultado.rows.length === 0) {
      return res.status(401).json({
        mensaje: 'Credenciales incorrectas'
      })
    }

    const usuario = resultado.rows[0]

    if (
      !usuario.activo ||
      usuario.rol !== 'administrador'
    ) {
      return res.status(403).json({
        mensaje: 'Acceso no autorizado'
      })
    }

    const passwordCorrecta = await bcrypt.compare(
      password,
      usuario.password_hash
    )

    if (!passwordCorrecta) {
      return res.status(401).json({
        mensaje: 'Credenciales incorrectas'
      })
    }

    // Renovar identificador de sesion
    await new Promise((resolve, reject) => {
      req.session.regenerate(error =>
        error ? reject(error) : resolve()
      )
    })

    req.session.administrador = {
      id_usuario: usuario.id_usuario
    }

    await new Promise((resolve, reject) => {
      req.session.save(error =>
        error ? reject(error) : resolve()
      )
    })

    res.json({
      mensaje: 'Sesion del administrador iniciada correctamente',
      usuario: {
        id_usuario: usuario.id_usuario,
        nombre: usuario.nombre,
        correo: usuario.correo,
        rol: usuario.rol
      }
    })

  } catch (error) {
    console.error(
      'Error de autenticacion:',
      error.message
    )

    res.status(500).json({
      mensaje: 'No se pudo verificar el inicio de sesion'
    })
  }
})

// =====================================================
// CONSULTAR SESION ACTUAL
// =====================================================

app.get(
  '/api/admin/sesion',
  verificarAdministrador,
  (req, res) => {
    const {
      id_usuario,
      nombre,
      correo,
      rol
    } = req.administrador

    res.json({
      autenticado: true,
      usuario: {
        id_usuario,
        nombre,
        correo,
        rol
      }
    })
  }
)

// =====================================================
// CERRAR SESION
// =====================================================

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy(error => {
    if (error) {
      console.error(
        'Error al cerrar sesion:',
        error.message
      )

      return res.status(500).json({
        mensaje: 'No se pudo cerrar la sesion'
      })
    }

    res.clearCookie('libreria.sid', {
      httpOnly: true,
      sameSite: esProduccion ? 'none' : 'lax',
      secure: esProduccion
    })

    res.json({
      mensaje: 'Sesion cerrada correctamente'
    })
  })
})

// =====================================================
// AUTENTICACION DE CLIENTES
// =====================================================
const origenesClientes = new Set([
  'http://localhost:5173', 'http://127.0.0.1:5173',
  'https://libreria-cristiana-web.onrender.com'
])
app.use('/api/clientes', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  const origen = req.get('Origin')
  if (origen && !origenesClientes.has(origen)) {
    return res.status(403).json({ mensaje: 'Origen no autorizado' })
  }
  if (req.method === 'POST' && !req.is('application/json')) {
    return res.status(415).json({ mensaje: 'Se requiere application/json' })
  }
  next()
})

// Limite local de intentos por IP; se reinicia con el servidor.
const intentosClientes = new Map()
function limitarClientes(req, res, next) {
  const ahora = Date.now()
  for (const [clave, valor] of intentosClientes) {
    if (valor.hasta <= ahora) intentosClientes.delete(clave)
  }
  const clave = req.ip
  if (!intentosClientes.has(clave) && intentosClientes.size >= 10000) {
    return res.status(503).json({ mensaje: 'Intenta mas tarde' })
  }
  const dato = intentosClientes.get(clave) || { cantidad: 0, hasta: ahora + 15 * 60000 }
  if (dato.cantidad >= 15) {
    res.set('Retry-After', String(Math.ceil((dato.hasta - ahora) / 1000)))
    return res.status(429).json({ mensaje: 'Demasiados intentos. Intenta mas tarde' })
  }
  dato.cantidad++
  intentosClientes.set(clave, dato)
  next()
}
const correoValidoCliente = correo => typeof correo === 'string' && correo.trim().length <= 150 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())
const passwordValidaCliente = password => typeof password === 'string' && password.length >= 8 && Buffer.byteLength(password, 'utf8') <= 72
const datosPublicosCliente = 'id_usuario, nombre, apellido, correo, telefono, rol'

async function verificarCliente(req, res, next) {
  try {
    const id = req.session?.cliente?.id_usuario
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(401).json({ mensaje: 'Debes iniciar sesion como cliente' })
    }
    const resultado = await pool.query(`SELECT ${datosPublicosCliente} FROM public.usuarios WHERE id_usuario = $1 AND activo = true AND rol = 'cliente'`, [id])
    if (!resultado.rows.length) return res.status(403).json({ mensaje: 'Acceso no autorizado' })
    req.cliente = resultado.rows[0]
    next()
  } catch (error) {
    console.error('Error al verificar cliente:', error.code || 'interno')
    res.status(500).json({ mensaje: 'No se pudo verificar la sesion' })
  }
}

app.post('/api/clientes/registro', limitarClientes, async (req, res) => {
  const { nombre, apellido, correo, password, telefono } = req.body || {}
  if (![nombre, apellido].every(v => typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= 50) || !correoValidoCliente(correo) || !passwordValidaCliente(password) || (telefono != null && (typeof telefono !== 'string' || telefono.trim().length > 20))) {
    return res.status(400).json({ mensaje: 'Datos invalidos. Usa una contraseña de al menos 8 caracteres y maximo 72 bytes' })
  }
  let conexion
  try {
    const email = correo.trim().toLowerCase()
    const hash = await bcrypt.hash(password, 12)
    conexion = await pool.connect()
    await conexion.query('BEGIN')
    await conexion.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [email])
    const existente = await conexion.query('SELECT 1 FROM public.usuarios WHERE LOWER(correo) = $1 LIMIT 1', [email])
    if (existente.rowCount) {
      await conexion.query('ROLLBACK')
      return res.status(409).json({ mensaje: 'No se pudo registrar este correo' })
    }
    const resultado = await conexion.query(`INSERT INTO public.usuarios (nombre, apellido, correo, password_hash, telefono, rol) VALUES ($1,$2,$3,$4,$5,'cliente') RETURNING ${datosPublicosCliente}`, [nombre.trim(), apellido.trim(), email, hash, telefono?.trim() || null])
    await conexion.query('COMMIT')
    res.status(201).json({ mensaje: 'Cliente registrado correctamente', usuario: resultado.rows[0] })
  } catch (error) {
    if (conexion) await conexion.query('ROLLBACK').catch(() => {})
    if (error.code === '23505') return res.status(409).json({ mensaje: 'No se pudo registrar este correo' })
    console.error('Error al registrar cliente:', error.code || 'interno')
    res.status(500).json({ mensaje: 'No se pudo registrar el cliente' })
  } finally {
    if (conexion) conexion.release()
  }
})

app.post('/api/clientes/login', limitarClientes, async (req, res) => {
  const { correo, password } = req.body || {}
  if (!correoValidoCliente(correo) || !passwordValidaCliente(password)) return res.status(400).json({ mensaje: 'Datos de inicio de sesion invalidos' })
  try {
    const resultado = await pool.query(`SELECT ${datosPublicosCliente}, password_hash, activo FROM public.usuarios WHERE LOWER(correo) = $1 LIMIT 2`, [correo.trim().toLowerCase()])
    const usuario = resultado.rows[0]
    if (resultado.rows.length !== 1 || !usuario.activo || usuario.rol !== 'cliente' || !(await bcrypt.compare(password, usuario.password_hash))) {
      return res.status(401).json({ mensaje: 'Credenciales incorrectas' })
    }
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()))
    req.session.cliente = { id_usuario: usuario.id_usuario }
    await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()))
    const { password_hash, activo, ...publico } = usuario
    res.json({ mensaje: 'Sesion iniciada correctamente', usuario: publico })
  } catch (error) {
    console.error('Error de login cliente:', error.code || 'interno')
    res.status(500).json({ mensaje: 'No se pudo iniciar sesion' })
  }
})

app.get('/api/clientes/sesion', verificarCliente, (req, res) => {
  res.json({ autenticado: true, usuario: req.cliente })
})
app.post('/api/clientes/logout', verificarCliente, (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ mensaje: 'No se pudo cerrar la sesion' })
    res.clearCookie('libreria.sid', { httpOnly: true, secure: esProduccion, sameSite: esProduccion ? 'none' : 'lax' })
    res.json({ mensaje: 'Sesion cerrada correctamente' })
  })
})

// =====================================================
// OBTENER CATALOGO DE LIBROS
// =====================================================

app.get('/api/libros', async (req, res) => {
  try {
    const consulta = `
      SELECT
        l.*,
        c.nombre AS tema
      FROM public.libros AS l
      LEFT JOIN public.categorias AS c
        ON l.id_categoria = c.id_categoria
      ORDER BY l.id_libro
    `

    const resultado = await pool.query(consulta)

    res.json(resultado.rows)

  } catch (error) {
    console.error(
      'Error al consultar libros:',
      error.message
    )

    res.status(500).json({
      mensaje: 'No se pudieron obtener los libros'
    })
  }
})

// =====================================================
// BUSQUEDA SEMANTICA DE LIBROS
// =====================================================

let busquedaSemanticaEnCurso = false

app.get('/api/busqueda-semantica', async (req, res) => {
  const q = req.query.q

  if (typeof q !== 'string' || q.trim().length < 3 || q.length > 300) {
    return res.status(400).json({
      mensaje: 'Ingresa una consulta de entre 3 y 300 caracteres'
    })
  }

  // Limitar el trabajo simultaneo del modelo en este proceso.
  if (busquedaSemanticaEnCurso) {
    res.set('Retry-After', '3')
    return res.status(503).json({
      mensaje: 'El buscador esta ocupado. Intenta nuevamente en unos segundos'
    })
  }

  busquedaSemanticaEnCurso = true
  res.set('Cache-Control', 'no-store')

  try {
    const { generarEmbedding, MODELO } = await import('./modeloSemantico.mjs')
    const vector = await generarEmbedding(q.trim(), 'query')

    const resultado = await pool.query(`
      SELECT l.*, c.nombre AS tema,
             1 - (s.embedding <=> $1::vector) AS similitud
      FROM public.libros_semantica AS s
      INNER JOIN public.libros AS l ON l.id_libro = s.id_libro
      LEFT JOIN public.categorias AS c ON c.id_categoria = l.id_categoria
      WHERE l.activo = true AND s.modelo_embedding = $2
      ORDER BY s.embedding <=> $1::vector, l.id_libro
      LIMIT 5
    `, [JSON.stringify(vector), MODELO])

    res.json(resultado.rows)
  } catch (error) {
    console.error('Error en busqueda semantica:', error.message)
    res.status(500).json({
      mensaje: 'No se pudo realizar la busqueda semantica'
    })
  } finally {
    busquedaSemanticaEnCurso = false
  }
})

// =====================================================
// RECOMENDADOR PERSONALIZADO (sin guardar datos personales)
// =====================================================
app.post('/api/recomendaciones-personalizadas', async (req, res) => {
  const { edad, nivel_conocimiento, intereses, objetivo_lectura, minutos_disponibles } = req.body || {}
  const niveles = ['principiante', 'intermedio', 'avanzado']
  if (!Number.isInteger(edad) || edad < 1 || edad > 120 ||
      !niveles.includes(nivel_conocimiento) ||
      !Number.isInteger(minutos_disponibles) || minutos_disponibles < 1 || minutos_disponibles > 1440 ||
      ![intereses, objetivo_lectura].every(t => typeof t === 'string' && t.trim().length >= 3 && t.length <= 300)) {
    return res.status(400).json({ mensaje: 'Completa los datos del perfil de lectura correctamente' })
  }
  if (busquedaSemanticaEnCurso) {
    res.set('Retry-After', '3')
    return res.status(503).json({ mensaje: 'El modelo esta ocupado. Intenta nuevamente' })
  }
  busquedaSemanticaEnCurso = true
  res.set('Cache-Control', 'no-store')
  try {
    const { generarEmbedding, MODELO } = await import('./modeloSemantico.mjs')
    const vector = await generarEmbedding(`${objetivo_lectura.trim()}. Intereses: ${intereses.trim()}`, 'query')
    const resultado = await pool.query(`
      SELECT l.*, c.nombre AS tema,
             1 - (s.embedding <=> $1::vector) AS similitud
      FROM public.libros_semantica s
      JOIN public.libros l ON l.id_libro = s.id_libro
      LEFT JOIN public.categorias c ON c.id_categoria = l.id_categoria
      WHERE l.activo = true AND s.modelo_embedding = $2
        AND l.edad_minima <= $3 AND l.minutos_lectura <= $4
        AND l.nivel_lectura = ANY($5::varchar[])
      ORDER BY s.embedding <=> $1::vector, l.id_libro
      LIMIT 5
    `, [JSON.stringify(vector), MODELO, edad, minutos_disponibles,
        niveles.slice(0, niveles.indexOf(nivel_conocimiento) + 1)])
    res.json(resultado.rows.map(libro => ({ ...libro,
      motivo: `Relacionado con tus intereses y objetivo de lectura. Nivel ${libro.nivel_lectura}; sesiones sugeridas de ${libro.minutos_lectura} minutos; edad orientativa desde ${libro.edad_minima} años.`
    })))
  } catch (error) {
    console.error('Error en recomendador:', error.message)
    res.status(500).json({ mensaje: 'No se pudieron generar las recomendaciones' })
  } finally {
    busquedaSemanticaEnCurso = false
  }
})

// =====================================================
// GENERAR RUTA DE APRENDIZAJE SIN PERSISTENCIA
// =====================================================
app.post('/api/rutas-aprendizaje/generar', async (req, res) => {
  const { edad, nivel_conocimiento, intereses, objetivo_lectura, minutos_disponibles } = req.body || {}
  const niveles = ['principiante', 'intermedio', 'avanzado']
  if (!Number.isInteger(edad) || edad < 1 || edad > 120 ||
      !niveles.includes(nivel_conocimiento) ||
      !Number.isInteger(minutos_disponibles) || minutos_disponibles < 1 || minutos_disponibles > 1440 ||
      ![intereses, objetivo_lectura].every(t => typeof t === 'string' && t.trim().length >= 3 && t.length <= 300)) {
    return res.status(400).json({ mensaje: 'Completa los datos del perfil de lectura correctamente' })
  }
  if (busquedaSemanticaEnCurso) {
    res.set('Retry-After', '3')
    return res.status(503).json({ mensaje: 'El modelo esta ocupado. Intenta nuevamente' })
  }
  busquedaSemanticaEnCurso = true
  res.set('Cache-Control', 'no-store')
  try {
    const { generarEmbedding, MODELO } = await import('./modeloSemantico.mjs')
    const vector = await generarEmbedding(`${objetivo_lectura.trim()}. Intereses: ${intereses.trim()}`, 'query')
    const resultado = await pool.query(`
      SELECT l.*, c.nombre AS tema,
             1 - (s.embedding <=> $1::vector) AS similitud
      FROM public.libros_semantica s
      JOIN public.libros l ON l.id_libro = s.id_libro
      LEFT JOIN public.categorias c ON c.id_categoria = l.id_categoria
      WHERE l.activo = true AND s.modelo_embedding = $2
        AND l.edad_minima <= $3 AND l.minutos_lectura <= $4
        AND l.nivel_lectura = ANY($5::varchar[])
      ORDER BY s.embedding <=> $1::vector, l.id_libro
      LIMIT 3
    `, [JSON.stringify(vector), MODELO, edad, minutos_disponibles,
        niveles.slice(0, niveles.indexOf(nivel_conocimiento) + 1)])
    const libros = resultado.rows.sort((a, b) =>
      niveles.indexOf(a.nivel_lectura) - niveles.indexOf(b.nivel_lectura) ||
      Number(b.similitud) - Number(a.similitud) || a.id_libro - b.id_libro)
    const etapas = libros.map((libro, indice) => ({
      ...libro,
      orden: indice + 1,
      objetivo_etapa: `Estudiar ${libro.titulo} y relacionar sus enseñanzas con tu objetivo de aprendizaje.`,
      motivo_recomendacion: `Seleccionado por similitud semantica y compatibilidad con tu perfil. Nivel ${libro.nivel_lectura}.`,
      minutos_sugeridos: libro.minutos_lectura
    }))
    res.json({
      titulo: 'Tu ruta de aprendizaje cristiana',
      objetivo_aprendizaje: objetivo_lectura.trim(),
      nivel_inicial: nivel_conocimiento,
      minutos_diarios: minutos_disponibles,
      total_etapas: etapas.length,
      etapas,
      mensaje: etapas.length < 2 ? 'El catalogo no contiene suficientes libros compatibles para una ruta de varias etapas.' : 'Ruta sugerida, ordenada por dificultad y similitud semantica.',
      guardada: false
    })
  } catch (error) {
    console.error('Error al generar ruta:', error.message)
    res.status(500).json({ mensaje: 'No se pudo generar la ruta de aprendizaje' })
  } finally {
    busquedaSemanticaEnCurso = false
  }
})

// PERSISTENCIA DE APRENDIZAJE (solo clientes autenticados)
const nivelesRuta = ['principiante', 'intermedio', 'avanzado']
app.use('/api/clientes/aprendizaje', verificarCliente)
app.use('/api/clientes/aprendizaje', (req,res,next) => {
  if (['POST','PUT','PATCH'].includes(req.method) && !req.is('application/json')) return res.status(415).json({mensaje:'Se requiere application/json'})
  next()
})
app.get('/api/clientes/aprendizaje/perfil', async (req,res) => {
  try {
    const r = await pool.query('SELECT * FROM public.perfiles_lectura WHERE id_usuario=$1',[req.cliente.id_usuario])
    res.json({perfil:r.rows[0] || null})
  } catch(e) { console.error(e.code); res.status(500).json({mensaje:'No se pudo consultar el perfil'}) }
})
app.post('/api/clientes/aprendizaje/rutas', async (req,res) => {
  const {edad,nivel_conocimiento,intereses,objetivo_lectura,minutos_disponibles,preferencia_lectura} = req.body || {}
  if (!Number.isInteger(edad) || edad<1 || edad>120 || !nivelesRuta.includes(nivel_conocimiento) || !Number.isInteger(minutos_disponibles) || minutos_disponibles<5 || minutos_disponibles>180 || ![intereses,objetivo_lectura].every(t=>typeof t==='string' && t.trim().length>=3 && t.length<=300) || (preferencia_lectura != null && (typeof preferencia_lectura!=='string' || preferencia_lectura.length>50))) return res.status(400).json({mensaje:'Perfil invalido: indica entre 5 y 180 minutos diarios'})
  if (busquedaSemanticaEnCurso) return res.status(503).json({mensaje:'Modelo ocupado, intenta nuevamente'})
  busquedaSemanticaEnCurso=true
  let db
  try {
    const {generarEmbedding,MODELO}=await import('./modeloSemantico.mjs')
    const vector=await generarEmbedding(`${objetivo_lectura.trim()}. Intereses: ${intereses.trim()}`,'query')
    db=await pool.connect()
    await db.query('BEGIN')
    const r=await db.query(`SELECT l.id_libro,l.titulo,l.nivel_lectura,l.minutos_lectura,1-(s.embedding <=> $1::vector) AS similitud FROM public.libros_semantica s JOIN public.libros l ON l.id_libro=s.id_libro WHERE l.activo=true AND s.modelo_embedding=$2 AND l.edad_minima<=$3 AND l.minutos_lectura<=$4 AND l.minutos_lectura>0 AND l.nivel_lectura=ANY($5::varchar[]) ORDER BY s.embedding <=> $1::vector,l.id_libro LIMIT 3`,[JSON.stringify(vector),MODELO,edad,minutos_disponibles,nivelesRuta.slice(0,nivelesRuta.indexOf(nivel_conocimiento)+1)])
    if(r.rows.length<2){await db.query('ROLLBACK');return res.status(422).json({mensaje:'No hay suficientes libros compatibles para guardar una ruta'})}
    const libros=r.rows.sort((a,b)=>nivelesRuta.indexOf(a.nivel_lectura)-nivelesRuta.indexOf(b.nivel_lectura)||Number(b.similitud)-Number(a.similitud)||a.id_libro-b.id_libro)
    const uid=req.cliente.id_usuario
    await db.query(`INSERT INTO public.perfiles_lectura(id_usuario,edad,nivel_conocimiento,intereses,objetivo_lectura,minutos_disponibles,preferencia_lectura) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id_usuario) DO UPDATE SET edad=EXCLUDED.edad,nivel_conocimiento=EXCLUDED.nivel_conocimiento,intereses=EXCLUDED.intereses,objetivo_lectura=EXCLUDED.objetivo_lectura,minutos_disponibles=EXCLUDED.minutos_disponibles,preferencia_lectura=EXCLUDED.preferencia_lectura,fecha_actualizacion=now()`,[uid,edad,nivel_conocimiento,intereses.trim(),objetivo_lectura.trim(),minutos_disponibles,preferencia_lectura?.trim()||null])
    const ruta=(await db.query(`INSERT INTO public.rutas_aprendizaje(id_usuario,titulo,objetivo_aprendizaje,nivel_inicial,minutos_diarios) VALUES($1,$2,$3,$4,$5) RETURNING *`,[uid,'Tu ruta de aprendizaje cristiana',objetivo_lectura.trim(),nivel_conocimiento,minutos_disponibles])).rows[0]
    const etapas=[]
    for(const [i,l] of libros.entries()){
      const d=(await db.query(`INSERT INTO public.detalle_rutas(id_ruta,id_libro,orden,objetivo_etapa,motivo_recomendacion,minutos_sugeridos) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[ruta.id_ruta,l.id_libro,i+1,`Estudiar ${l.titulo} y relacionar sus enseñanzas con tu objetivo de aprendizaje.`,`Seleccionado por similitud semantica y compatibilidad con tu perfil. Nivel ${l.nivel_lectura}.`,l.minutos_lectura])).rows[0]
      await db.query('INSERT INTO public.progreso_lectura(id_detalle_ruta) VALUES($1)',[d.id_detalle_ruta])
      etapas.push({...d,titulo:l.titulo,porcentaje_avance:0})
    }
    await db.query('COMMIT')
    res.status(201).json({...ruta,etapas,total_etapas:etapas.length,guardada:true,mensaje:'Ruta guardada correctamente'})
  } catch(e){if(db) await db.query('ROLLBACK').catch(()=>{});console.error('Error guardar ruta:',e.code||e.message);res.status(500).json({mensaje:'No se pudo guardar la ruta'})} finally {if(db)db.release();busquedaSemanticaEnCurso=false}
})
app.get('/api/clientes/aprendizaje/rutas',async(req,res)=>{
  try {
    const r=await pool.query(`SELECT r.*,COALESCE((SELECT json_agg(to_jsonb(d)||jsonb_build_object('titulo',l.titulo,'porcentaje_avance',COALESCE(p.porcentaje_avance,0)) ORDER BY d.orden) FROM public.detalle_rutas d JOIN public.libros l ON l.id_libro=d.id_libro LEFT JOIN public.progreso_lectura p ON p.id_detalle_ruta=d.id_detalle_ruta WHERE d.id_ruta=r.id_ruta),'[]'::json) AS etapas FROM public.rutas_aprendizaje r WHERE r.id_usuario=$1 ORDER BY r.id_ruta DESC`,[req.cliente.id_usuario])
    res.json(r.rows)
  } catch(e){console.error(e.code);res.status(500).json({mensaje:'No se pudieron consultar las rutas'})}
})
app.patch('/api/clientes/aprendizaje/rutas/:id/etapas/:detalle/progreso',async(req,res)=>{
  const id=Number(req.params.id), detalle=Number(req.params.detalle), avance=req.body?.porcentaje_avance
  if(![id,detalle].every(n=>Number.isSafeInteger(n)&&n>0)||!Number.isInteger(avance)||avance<0||avance>100)return res.status(400).json({mensaje:'Progreso invalido'})
  let db
  try{
    db=await pool.connect();await db.query('BEGIN')
    const r=await db.query('SELECT estado FROM public.rutas_aprendizaje WHERE id_ruta=$1 AND id_usuario=$2 FOR UPDATE',[id,req.cliente.id_usuario])
    const d=await db.query('SELECT 1 FROM public.detalle_rutas WHERE id_ruta=$1 AND id_detalle_ruta=$2',[id,detalle])
    if(!r.rowCount||!d.rowCount){await db.query('ROLLBACK');return res.status(404).json({mensaje:'Ruta o etapa no encontrada'})}
    if(r.rows[0].estado==='cancelada'){await db.query('ROLLBACK');return res.status(409).json({mensaje:'Ruta cancelada'})}
    const p=await db.query(`UPDATE public.progreso_lectura SET porcentaje_avance=$1,fecha_inicio=CASE WHEN $1>0 THEN COALESCE(fecha_inicio,now()) ELSE fecha_inicio END,fecha_finalizacion=CASE WHEN $1=100 THEN COALESCE(fecha_finalizacion,now()) ELSE NULL END,fecha_actualizacion=now() WHERE id_detalle_ruta=$2 RETURNING *`,[avance,detalle])
    if(!p.rowCount)throw new Error('Progreso no inicializado')
    const estado=(await db.query(`UPDATE public.rutas_aprendizaje SET estado=CASE WHEN NOT EXISTS(SELECT 1 FROM public.detalle_rutas d LEFT JOIN public.progreso_lectura p ON p.id_detalle_ruta=d.id_detalle_ruta WHERE d.id_ruta=$1 AND COALESCE(p.porcentaje_avance,0)<100) THEN 'completada' ELSE 'activa' END WHERE id_ruta=$1 RETURNING estado`,[id])).rows[0].estado
    await db.query('COMMIT');res.json({progreso:p.rows[0],estado})
  }catch(e){if(db)await db.query('ROLLBACK').catch(()=>{});console.error(e.code||e.message);res.status(500).json({mensaje:'No se pudo actualizar el progreso'})}finally{if(db)db.release()}
})

// =====================================================
// REGISTRAR SOLICITUD DE RESERVA
// VALIDACION DE STOCK
// =====================================================

app.post('/api/solicitudes-reserva', async (req, res) => {
  try {
    const {
      id_libro,
      nombre_cliente,
      contacto_cliente
    } = req.body || {}

    const libroId = Number(id_libro)

    if (
      !Number.isSafeInteger(libroId) ||
      libroId <= 0 ||
      typeof nombre_cliente !== 'string' ||
      typeof contacto_cliente !== 'string' ||
      !nombre_cliente.trim() ||
      !contacto_cliente.trim()
    ) {
      return res.status(400).json({
        mensaje: 'Debes indicar un libro, nombre y contacto validos'
      })
    }

    const nombre = nombre_cliente.trim()
    const contacto = contacto_cliente.trim()

    if (
      nombre.length > 150 ||
      contacto.length > 150
    ) {
      return res.status(400).json({
        mensaje: 'El nombre y el contacto no pueden superar 150 caracteres'
      })
    }

    // Consultar disponibilidad del libro
    const libro = await pool.query(
      `SELECT
         id_libro,
         titulo,
         stock,
         activo
       FROM public.libros
       WHERE id_libro = $1`,
      [libroId]
    )

    if (libro.rows.length === 0) {
      return res.status(404).json({
        mensaje: 'El libro seleccionado no existe'
      })
    }

    const libroSeleccionado = libro.rows[0]

    // Verificar que el libro este activo
    if (!libroSeleccionado.activo) {
      return res.status(409).json({
        mensaje: 'El libro no se encuentra disponible'
      })
    }

    // Impedir solicitudes de libros agotados
    if (Number(libroSeleccionado.stock) <= 0) {
      return res.status(409).json({
        mensaje: 'El libro se encuentra agotado'
      })
    }

    // Registrar solicitud pendiente.
    // El stock se descuenta al confirmar.

    const consulta = `
      INSERT INTO public.solicitudes_reserva
        (id_libro, nombre_cliente, contacto_cliente)
      SELECT $1, $2, $3
      FROM public.libros
      WHERE id_libro = $1
        AND activo = true
        AND stock > 0
      RETURNING
        id_solicitud,
        id_libro,
        nombre_cliente,
        contacto_cliente,
        fecha_solicitud,
        estado
    `

    const resultado = await pool.query(
      consulta,
      [libroId, nombre, contacto]
    )

    if (resultado.rows.length === 0) {
      return res.status(409).json({
        mensaje: 'El libro ya no se encuentra disponible'
      })
    }

    res.status(201).json({
      mensaje: 'Solicitud de reserva registrada correctamente',
      solicitud: resultado.rows[0],
      libro: libroSeleccionado.titulo
    })

  } catch (error) {
    console.error(
      'Error al registrar solicitud:',
      error.message
    )

    res.status(500).json({
      mensaje: 'No se pudo registrar la solicitud de reserva'
    })
  }
})

// =====================================================
// REGISTRAR RESERVA TECNICA CON USUARIO EXISTENTE
// RUTA CONSERVADA PARA LAS PRUEBAS ANTERIORES
// ACCESO EXCLUSIVO DEL ADMINISTRADOR
// =====================================================

app.post(
  '/api/reservas',
  verificarAdministrador,
  async (req, res) => {
    let cliente
    let transaccionIniciada = false

    try {
      const idUsuario = Number(req.body?.id_usuario)
      const idLibro = Number(req.body?.id_libro)

      if (
        !Number.isSafeInteger(idUsuario) ||
        idUsuario <= 0 ||
        !Number.isSafeInteger(idLibro) ||
        idLibro <= 0
      ) {
        return res.status(400).json({
          mensaje: 'Debes indicar un usuario y un libro validos'
        })
      }

      cliente = await pool.connect()

      await cliente.query('BEGIN')
      transaccionIniciada = true

      const libro = await cliente.query(
        `SELECT id_libro, precio, stock, activo
         FROM public.libros
         WHERE id_libro = $1`,
        [idLibro]
      )

      if (libro.rows.length === 0) {
        await cliente.query('ROLLBACK')
        transaccionIniciada = false

        return res.status(404).json({
          mensaje: 'El libro no existe'
        })
      }

      if (
        !libro.rows[0].activo ||
        Number(libro.rows[0].stock) <= 0
      ) {
        await cliente.query('ROLLBACK')
        transaccionIniciada = false

        return res.status(409).json({
          mensaje: 'El libro no tiene stock disponible'
        })
      }

      const usuario = await cliente.query(
        `SELECT id_usuario
         FROM public.usuarios
         WHERE id_usuario = $1`,
        [idUsuario]
      )

      if (usuario.rows.length === 0) {
        await cliente.query('ROLLBACK')
        transaccionIniciada = false

        return res.status(404).json({
          mensaje: 'El usuario no existe'
        })
      }

      const reserva = await cliente.query(
        `INSERT INTO public.reservas (id_usuario)
         VALUES ($1)
         RETURNING id_reserva, id_usuario, estado`,
        [idUsuario]
      )

      const idReserva = reserva.rows[0].id_reserva

      await cliente.query(
        `INSERT INTO public.detalle_reservas
          (id_reserva, id_libro, cantidad, precio_unitario)
         VALUES ($1, $2, $3, $4)`,
        [
          idReserva,
          idLibro,
          1,
          libro.rows[0].precio
        ]
      )

      await cliente.query('COMMIT')
      transaccionIniciada = false

      res.status(201).json({
        mensaje: 'Reserva de prueba registrada correctamente',
        id_reserva: idReserva,
        id_usuario: idUsuario,
        id_libro: idLibro,
        estado: reserva.rows[0].estado
      })

    } catch (error) {
      if (cliente && transaccionIniciada) {
        try {
          await cliente.query('ROLLBACK')
        } catch (rollbackError) {
          console.error(
            'Error al revertir reserva:',
            rollbackError.message
          )
        }
      }

      console.error(
        'Error al registrar reserva:',
        error.message
      )

      res.status(500).json({
        mensaje: 'No se pudo registrar la reserva'
      })

    } finally {
      if (cliente) {
        cliente.release()
      }
    }
  }
)

// =====================================================
// CONSULTAR SOLICITUDES DE RESERVA
// ADMINISTRADOR
// =====================================================

app.get(
  '/api/admin/solicitudes-reserva',
  verificarAdministrador,
  async (req, res) => {
    try {
      const consulta = `
        SELECT
          s.id_solicitud,
          s.id_libro,
          l.titulo AS libro,
          s.nombre_cliente,
          s.contacto_cliente,
          s.fecha_solicitud,
          s.estado,
          l.stock
        FROM public.solicitudes_reserva AS s
        INNER JOIN public.libros AS l
          ON s.id_libro = l.id_libro
        ORDER BY
          s.fecha_solicitud DESC,
          s.id_solicitud DESC
      `

      const resultado = await pool.query(consulta)

      res.json(resultado.rows)

    } catch (error) {
      console.error(
        'Error al consultar solicitudes:',
        error.message
      )

      res.status(500).json({
        mensaje: 'No se pudieron consultar las solicitudes'
      })
    }
  }
)

// =====================================================
// CAMBIAR ESTADO DE UNA SOLICITUD
// CONTROL AUTOMATICO DE STOCK
// =====================================================

app.patch(
  '/api/admin/solicitudes-reserva/:id/estado',
  verificarAdministrador,
  async (req, res) => {
    let cliente
    let transaccionIniciada = false

    try {
      const idSolicitud = Number(req.params.id)
      const estado = req.body?.estado

      if (
        !Number.isSafeInteger(idSolicitud) ||
        idSolicitud <= 0
      ) {
        return res.status(400).json({
          mensaje: 'El ID de solicitud no es valido'
        })
      }

      const estadosPermitidos = [
        'pendiente',
        'confirmada',
        'cancelada'
      ]

      if (
        typeof estado !== 'string' ||
        !estadosPermitidos.includes(estado)
      ) {
        return res.status(400).json({
          mensaje: 'Estado invalido. Usa pendiente, confirmada o cancelada'
        })
      }

      cliente = await pool.connect()

      // Iniciar transaccion
      await cliente.query('BEGIN')
      transaccionIniciada = true

      // Bloquear la solicitud durante la operacion
      const resultadoSolicitud = await cliente.query(
        `SELECT
           id_solicitud,
           id_libro,
           nombre_cliente,
           contacto_cliente,
           fecha_solicitud,
           estado
         FROM public.solicitudes_reserva
         WHERE id_solicitud = $1
         FOR UPDATE`,
        [idSolicitud]
      )

      if (resultadoSolicitud.rows.length === 0) {
        await cliente.query('ROLLBACK')
        transaccionIniciada = false

        return res.status(404).json({
          mensaje: 'La solicitud no existe'
        })
      }

      const solicitud = resultadoSolicitud.rows[0]

      // Evitar descuentos duplicados
      if (solicitud.estado === estado) {
        await cliente.query('COMMIT')
        transaccionIniciada = false

        return res.json({
          mensaje: 'La solicitud ya tiene este estado',
          solicitud
        })
      }

      // Las solicitudes finalizadas no pueden
      // volver a modificarse.
      if (solicitud.estado !== 'pendiente') {
        await cliente.query('ROLLBACK')
        transaccionIniciada = false

        return res.status(409).json({
          mensaje: 'La solicitud ya fue finalizada'
        })
      }

      let stockActualizado = null

      // ===============================================
      // DESCONTAR STOCK AL CONFIRMAR LA RESERVA
      // ===============================================

      if (estado === 'confirmada') {
        const resultadoStock = await cliente.query(
          `UPDATE public.libros
           SET stock = stock - 1
           WHERE id_libro = $1
             AND stock > 0
             AND activo = true
           RETURNING stock`,
          [solicitud.id_libro]
        )

        // Impedir existencias negativas
        if (resultadoStock.rows.length === 0) {
          await cliente.query('ROLLBACK')
          transaccionIniciada = false

          return res.status(409).json({
            mensaje: 'No hay stock disponible para confirmar la reserva'
          })
        }

        stockActualizado = resultadoStock.rows[0].stock
      }

      // Cancelar una solicitud pendiente no modifica
      // las existencias.

      const resultado = await cliente.query(
        `UPDATE public.solicitudes_reserva
         SET estado = $1
         WHERE id_solicitud = $2
         RETURNING
           id_solicitud,
           id_libro,
           nombre_cliente,
           contacto_cliente,
           fecha_solicitud,
           estado`,
        [estado, idSolicitud]
      )

      if (resultado.rows.length === 0) {
        throw new Error(
          'No se pudo actualizar la solicitud'
        )
      }

      // Confirmar conjuntamente el cambio de estado
      // y el descuento del inventario.

      await cliente.query('COMMIT')
      transaccionIniciada = false

      if (estado === 'confirmada') {
        console.log(
          'Reserva confirmada:',
          idSolicitud,
          '| Libro:',
          solicitud.id_libro,
          '| Stock restante:',
          stockActualizado
        )
      }

      res.json({
        mensaje: 'Estado actualizado correctamente',
        solicitud: resultado.rows[0],
        stock_actualizado: stockActualizado
      })

    } catch (error) {
      if (cliente && transaccionIniciada) {
        try {
          await cliente.query('ROLLBACK')
        } catch (rollbackError) {
          console.error(
            'Error al revertir transaccion:',
            rollbackError.message
          )
        }
      }

      console.error(
        'Error al actualizar estado:',
        error.message
      )

      res.status(500).json({
        mensaje: 'No se pudo actualizar el estado de la solicitud'
      })

    } finally {
      if (cliente) {
        cliente.release()
      }
    }
  }
)

// =====================================================
// INICIAR SERVIDOR Y VERIFICAR CONEXION CON NEON
// PROYECTO DE TITULO - LIBRERIA CRISTIANA
// =====================================================

async function iniciarServidor() {
  try {
    const resultado = await pool.query(`
      SELECT
        current_database() AS base_datos,
        current_user AS usuario,
        inet_server_addr() AS direccion_servidor
    `)

    const conexion = resultado.rows[0]

    console.log('========================================')
    console.log('LIBRERIA CRISTIANA - PROYECTO IPLACEX')
    console.log('========================================')

    console.log(
      'Base de datos:',
      conexion.base_datos
    )

    console.log(
      'Usuario PostgreSQL:',
      conexion.usuario
    )

    console.log(
      'Servidor PostgreSQL:',
      conexion.direccion_servidor
    )

    if (process.env.DATABASE_URL) {
      console.log(
        'Conexion configurada mediante DATABASE_URL'
      )
    } else {
      console.log(
        'Conexion configurada con PostgreSQL local'
      )
    }

    console.log(
      'Conexion a PostgreSQL realizada correctamente'
    )

    // Verificar existencia de la columna stock
    const verificacionStock = await pool.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'libros'
        AND column_name = 'stock'
    `)

    if (verificacionStock.rows.length === 0) {
      throw new Error(
        'La tabla libros no contiene la columna stock'
      )
    }

    console.log(
      'Columna stock verificada correctamente'
    )

    console.log(
      'Modulo de control de inventario habilitado'
    )

    app.listen(PORT, () => {
      console.log('========================================')

      console.log(
        `Servidor funcionando en http://localhost:${PORT}`
      )

      console.log(
        `Catalogo disponible en http://localhost:${PORT}/api/libros`
      )

      console.log('========================================')
    })

  } catch (error) {
    console.error(
      'Error al iniciar el servidor:',
      error.message
    )

    await pool.end().catch(() => {})

    process.exitCode = 1
  }
}

iniciarServidor()
