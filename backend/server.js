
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
