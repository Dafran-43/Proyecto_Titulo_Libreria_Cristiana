<script setup>
import { computed, onMounted, ref } from 'vue'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000'
const API_URL = `${API_BASE}/api/libros`
const API_SOLICITUDES = `${API_BASE}/api/solicitudes-reserva`
const API_ADMIN = `${API_BASE}/api/admin`
const API_SEMANTICA = `${API_BASE}/api/busqueda-semantica`

const API_PERSONALIZADA = `${API_BASE}/api/recomendaciones-personalizadas`

// Recomendador personalizado
const perfilLectura = ref({ edad: '', nivel_conocimiento: 'principiante', intereses: '', objetivo_lectura: '', minutos_disponibles: 20 })
const recomendacionesPersonalizadas = ref([])
const consultandoPerfil = ref(false)
const perfilConsultado = ref(false)
const errorPerfil = ref('')
const recomendacionesConStock = computed(() => recomendacionesPersonalizadas.value.map(resultado => {
  const actual = libros.value.find(libro => libro.id === resultado.id)
  return { ...resultado, stock: actual ? actual.stock : resultado.stock }
}))

// Catálogo
const libros = ref([])
const busqueda = ref('')
const terminoAplicado = ref('')
const temaSeleccionado = ref('Todos')
const cargando = ref(true)
const error = ref('')

// Búsqueda semántica
const consultaSemantica = ref('')
const consultaRealizada = ref('')
const resultadosSemanticos = ref([])
const buscandoSemantica = ref(false)
const errorSemantica = ref('')
const ejemplosSemanticos = [
  'Quiero aprender a comunicarme con Dios',
  'Quiero comprender los fundamentos de mi fe',
  'Me interesa conocer la labor de los misioneros'
]
const resultadosConStock = computed(() => resultadosSemanticos.value.map(resultado => {
  const actual = libros.value.find(libro => libro.id === resultado.id)
  return { ...resultado, stock: actual ? actual.stock : resultado.stock }
}))

// Reservas de clientes
const libroReserva = ref(null)
const nombreReserva = ref('')
const contactoReserva = ref('')
const mensajeReserva = ref('')
const errorReserva = ref(false)
const enviandoReserva = ref(false)

// Recomendaciones
const recomendacion = ref('')

// Administración
const correoAdmin = ref('')
const passwordAdmin = ref('')
const administrador = ref(null)
const solicitudesAdmin = ref([])
const cargandoAdmin = ref(false)
const procesandoId = ref(null)
const mensajeAdmin = ref('')
const errorAdmin = ref(false)
const verificandoSesion = ref(true)

const temas = computed(() => [
  'Todos',
  ...new Set(libros.value.map(libro => libro.tema).filter(Boolean))
])

const librosFiltrados = computed(() => {
  const termino = terminoAplicado.value.toLocaleLowerCase('es').trim()

  return libros.value.filter(libro => {
    const coincideTema =
      temaSeleccionado.value === 'Todos' ||
      libro.tema === temaSeleccionado.value

    const texto = `${libro.titulo} ${libro.tema} ${libro.descripcion} ${libro.autor}`
      .toLocaleLowerCase('es')

    return coincideTema && (!termino || texto.includes(termino))
  })
})

const solicitudesPendientes = computed(() =>
  solicitudesAdmin.value.filter(s => s.estado === 'pendiente').length
)

function formatoPrecio(precio) {
  return new Intl.NumberFormat('es-CL', {
    style: 'currency',
    currency: 'CLP',
    maximumFractionDigits: 0
  }).format(precio)
}

function formatoFecha(fecha) {
  if (!fecha) return 'Sin fecha'

  const valor = new Date(fecha)
  if (Number.isNaN(valor.getTime())) return fecha

  return valor.toLocaleString('es-CL', {
    dateStyle: 'short',
    timeStyle: 'short'
  })
}

async function leerRespuesta(respuesta) {
  const datos = await respuesta.json().catch(() => ({}))

  if (!respuesta.ok) {
    throw new Error(datos.mensaje || `Error HTTP ${respuesta.status}`)
  }

  return datos
}

// Cargar libros desde PostgreSQL
async function cargarLibros() {
  cargando.value = true
  error.value = ''

  try {
    const respuesta = await fetch(API_URL, { cache: 'no-store' })
    const datos = await leerRespuesta(respuesta)

    if (!Array.isArray(datos)) {
      throw new Error('Formato de catálogo inesperado')
    }

    libros.value = datos.map(libro => ({
      id: libro.id_libro,
      titulo: libro.titulo,
      precio: Number(libro.precio),
      descripcion: libro.descripcion || '',
      tema: libro.tema || libro.nombre_categoria || libro.categoria || '',
      autor: libro.autor || libro.nombre_autor || '',
      imagen: libro.imagen_url || '',
      stock: Number(libro.stock ?? 0)
    }))
  } catch (e) {
    console.error(e)
    error.value = 'No se pudo cargar el catálogo. Comprueba que el servidor esté encendido.'
  } finally {
    cargando.value = false
  }
}

function buscarLibros() {
  terminoAplicado.value = busqueda.value

  document.getElementById('catalogo')?.scrollIntoView({
    behavior: 'smooth'
  })
}

// Consultar el buscador semántico del backend
async function buscarSemantica() {
  if (buscandoSemantica.value) return
  const consulta = consultaSemantica.value.trim()
  errorSemantica.value = ''
  resultadosSemanticos.value = []
  consultaRealizada.value = ''
  if (consulta.length < 3 || consulta.length > 200) {
    errorSemantica.value = 'Escribe una consulta de entre 3 y 200 caracteres.'
    return
  }
  buscandoSemantica.value = true
  try {
    const parametros = new URLSearchParams({ q: consulta })
    const respuesta = await fetch(`${API_SEMANTICA}?${parametros}`, { cache: 'no-store' })
    const datos = await leerRespuesta(respuesta)
    if (!Array.isArray(datos)) throw new Error('Formato de resultados inesperado.')
    await cargarLibros()
    resultadosSemanticos.value = datos.map(libro => ({
      id: libro.id_libro,
      titulo: libro.titulo,
      precio: Number(libro.precio),
      descripcion: libro.descripcion || '',
      tema: libro.tema || libro.nombre_categoria || '',
      autor: libro.autor || libro.nombre_autor || '',
      imagen: libro.imagen_url || '',
      stock: Number(libro.stock ?? 0),
      similitud: Number(libro.similitud)
    }))
    consultaRealizada.value = consulta
  } catch (e) {
    console.error(e)
    errorSemantica.value = `No se pudo realizar la búsqueda: ${e.message}`
  } finally {
    buscandoSemantica.value = false
  }
}

// Consultar recomendaciones según el perfil del lector
async function recomendarPersonalizado() {
  if (consultandoPerfil.value) return
  errorPerfil.value = ''
  perfilConsultado.value = false
  recomendacionesPersonalizadas.value = []
  const perfil = {
    ...perfilLectura.value,
    edad: Number(perfilLectura.value.edad),
    minutos_disponibles: Number(perfilLectura.value.minutos_disponibles),
    intereses: perfilLectura.value.intereses.trim(),
    objetivo_lectura: perfilLectura.value.objetivo_lectura.trim()
  }
  if (!Number.isInteger(perfil.edad) || perfil.edad < 1 || perfil.edad > 120 ||
      !Number.isInteger(perfil.minutos_disponibles) || perfil.minutos_disponibles < 5 || perfil.minutos_disponibles > 180 ||
      !['principiante', 'intermedio', 'avanzado'].includes(perfil.nivel_conocimiento) ||
      ![perfil.intereses, perfil.objetivo_lectura].every(t => t.length >= 3 && t.length <= 300)) {
    errorPerfil.value = 'Completa correctamente todos los datos del perfil.'
    return
  }
  consultandoPerfil.value = true
  try {
    const respuesta = await fetch(API_PERSONALIZADA, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(perfil)
    })
    const datos = await leerRespuesta(respuesta)
    if (!Array.isArray(datos)) throw new Error('Formato de recomendaciones inesperado.')
    await cargarLibros()
    recomendacionesPersonalizadas.value = datos.map(libro => ({
      id: libro.id_libro,
      titulo: libro.titulo,
      precio: Number(libro.precio),
      descripcion: libro.descripcion || '',
      tema: libro.tema || '',
      autor: libro.autor || libro.nombre_autor || '',
      imagen: libro.imagen_url || '',
      stock: Number(libro.stock ?? 0),
      similitud: Number(libro.similitud),
      nivel: libro.nivel_lectura,
      edadMinima: libro.edad_minima,
      minutos: libro.minutos_lectura,
      motivo: libro.motivo || ''
    }))
    perfilConsultado.value = true
  } catch (e) {
    errorPerfil.value = `No se pudieron obtener recomendaciones: ${e.message}`
  } finally {
    consultandoPerfil.value = false
  }
}

// Recomendaciones por reglas
function recomendar(tema) {
  const reglas = {
    orar: ['oración', 'orar'],
    fe: ['fe', 'cristianismo'],
    crecer: ['vida cristiana', 'conocimiento de dios', 'santidad'],
    misiones: ['misiones', 'misionera']
  }

  const palabras = reglas[tema] || []

  const encontrado = libros.value.find(libro => {
    const texto = `${libro.titulo} ${libro.tema} ${libro.descripcion}`
      .toLocaleLowerCase('es')

    return libro.stock > 0 && palabras.some(palabra => texto.includes(palabra))
  })

  recomendacion.value = encontrado
    ? `Te recomendamos «${encontrado.titulo}». Puedes encontrarlo en nuestro catálogo.`
    : 'Por el momento no encontramos un libro para ese interés.'
}

// Solicitudes de reserva
function elegirReserva(libro) {
  if (!(libro.stock > 0)) return
  libroReserva.value = libro
  mensajeReserva.value = ''
  errorReserva.value = false

  document.getElementById('reservas')?.scrollIntoView({
    behavior: 'smooth'
  })
}

async function enviarInteres() {
  if (enviandoReserva.value) return

  errorReserva.value = false

  if (
    !libroReserva.value ||
    !nombreReserva.value.trim() ||
    !contactoReserva.value.trim()
  ) {
    mensajeReserva.value = 'Selecciona un libro y completa tus datos.'
    errorReserva.value = true
    return
  }

  const libroActual = libros.value.find(libro => libro.id === libroReserva.value.id)
  if (!libroActual || !(libroActual.stock > 0)) {
    mensajeReserva.value = 'Este libro no tiene stock disponible.'
    errorReserva.value = true
    return
  }

  enviandoReserva.value = true
  mensajeReserva.value = ''

  try {
    const respuesta = await fetch(API_SOLICITUDES, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        id_libro: libroReserva.value.id,
        nombre_cliente: nombreReserva.value.trim(),
        contacto_cliente: contactoReserva.value.trim()
      })
    })

    const datos = await leerRespuesta(respuesta)

    const numero = datos.solicitud?.id_solicitud
    const estado = datos.solicitud?.estado || 'pendiente'

    mensajeReserva.value =
      `Solicitud N.º ${numero ?? 'registrada'} guardada correctamente. Estado: ${estado}.`

    nombreReserva.value = ''
    contactoReserva.value = ''
  } catch (e) {
    console.error(e)
    errorReserva.value = true
    mensajeReserva.value = `No se pudo registrar la reserva: ${e.message}`
  } finally {
    enviandoReserva.value = false
  }
}

// Consultar sesión del administrador
async function verificarSesion() {
  verificandoSesion.value = true

  try {
    const respuesta = await fetch(`${API_ADMIN}/sesion`, {
      credentials: 'include'
    })

    if (respuesta.status === 401) {
      administrador.value = null
      return
    }

    const datos = await leerRespuesta(respuesta)

    administrador.value = datos.usuario || null

    if (administrador.value) {
      await cargarSolicitudes()
    }
  } catch (e) {
    console.error('No se pudo verificar la sesión:', e)
    administrador.value = null
  } finally {
    verificandoSesion.value = false
  }
}

// Iniciar sesión
async function iniciarSesionAdmin() {
  if (cuentaOcupada.value || cargandoAdmin.value || ocupadoAprendizaje.value) return
  mensajeAdmin.value = ''
  errorAdmin.value = false

  if (!correoAdmin.value.trim() || !passwordAdmin.value) {
    mensajeAdmin.value = 'Ingresa tu correo y contraseña.'
    errorAdmin.value = true
    return
  }

  cargandoAdmin.value = true

  try {
    const respuesta = await fetch(`${API_ADMIN}/login`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        correo: correoAdmin.value.trim(),
        password: passwordAdmin.value
      })
    })

    const datos = await leerRespuesta(respuesta)

    administrador.value = datos.usuario || null
    passwordAdmin.value = ''

    if (!administrador.value) {
      throw new Error('No se recibieron los datos del administrador.')
    }

    cliente.value = null
    limpiarAprendizaje()
    mensajeCuenta.value = ''
    mensajeAdmin.value = 'Sesión iniciada correctamente.'

    await cargarSolicitudes()
  } catch (e) {
    administrador.value = null
    errorAdmin.value = true
    mensajeAdmin.value = e.message
  } finally {
    cargandoAdmin.value = false
  }
}

// Consultar reservas
async function cargarSolicitudes() {
  cargandoAdmin.value = true

  try {
    const respuesta = await fetch(`${API_ADMIN}/solicitudes-reserva`, {
      credentials: 'include'
    })

    if (respuesta.status === 401) {
      administrador.value = null
      solicitudesAdmin.value = []
      throw new Error('La sesión ha expirado. Inicia sesión nuevamente.')
    }

    const datos = await leerRespuesta(respuesta)

    if (!Array.isArray(datos)) {
      throw new Error('Formato de solicitudes inesperado.')
    }

    solicitudesAdmin.value = datos
  } catch (e) {
    console.error(e)
    errorAdmin.value = true
    mensajeAdmin.value = e.message
  } finally {
    cargandoAdmin.value = false
  }
}

// Cambiar estado de una reserva
async function cambiarEstado(solicitud, nuevoEstado) {
  if (procesandoId.value !== null) return

  const confirmado = window.confirm(
    `¿Deseas cambiar la solicitud N.º ${solicitud.id_solicitud} a "${nuevoEstado}"?`
  )

  if (!confirmado) return

  procesandoId.value = solicitud.id_solicitud
  mensajeAdmin.value = ''
  errorAdmin.value = false

  try {
    const respuesta = await fetch(
      `${API_ADMIN}/solicitudes-reserva/${solicitud.id_solicitud}/estado`,
      {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          estado: nuevoEstado
        })
      }
    )

    await leerRespuesta(respuesta)

    await cargarSolicitudes()
    await cargarLibros()

    mensajeAdmin.value =
      `Solicitud N.º ${solicitud.id_solicitud} actualizada a "${nuevoEstado}".`
  } catch (e) {
    errorAdmin.value = true
    mensajeAdmin.value = e.message
  } finally {
    procesandoId.value = null
  }
}

// Cerrar sesión
async function cerrarSesionAdmin() {
  mensajeAdmin.value = ''
  errorAdmin.value = false

  try {
    const respuesta = await fetch(`${API_ADMIN}/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    })

    await leerRespuesta(respuesta)

    administrador.value = null
    solicitudesAdmin.value = []
    correoAdmin.value = ''
    passwordAdmin.value = ''

    mensajeAdmin.value = 'Sesión cerrada correctamente.'
  } catch (e) {
    errorAdmin.value = true
    mensajeAdmin.value = `No se pudo cerrar la sesión: ${e.message}`
  }
}


// Rutas de aprendizaje
const API_RUTAS = `${API_BASE}/api/rutas-aprendizaje/generar`
const perfilRuta = ref({ edad: '', nivel_conocimiento: 'principiante', intereses: '', objetivo_lectura: '', minutos_disponibles: 20 })
const rutaGenerada = ref(null)
const generandoRuta = ref(false)
const errorRuta = ref('')
const etapasConStock = computed(() => (rutaGenerada.value?.etapas || []).map(etapa => {
  const actual = libros.value.find(libro => libro.id === etapa.id_libro)
  return { ...etapa, id: etapa.id_libro, stock: actual ? actual.stock : Number(etapa.stock ?? 0) }
}))
function copiarPerfilRuta() {
  perfilRuta.value = { ...perfilLectura.value }
  rutaGenerada.value = null
  errorRuta.value = ''
}
async function generarRuta() {
  if (generandoRuta.value) return
  errorRuta.value = ''
  rutaGenerada.value = null
  perfilRutaGenerada.value = null
  const perfil = { ...perfilRuta.value, edad: Number(perfilRuta.value.edad), minutos_disponibles: Number(perfilRuta.value.minutos_disponibles), intereses: perfilRuta.value.intereses.trim(), objetivo_lectura: perfilRuta.value.objetivo_lectura.trim() }
  if (!Number.isInteger(perfil.edad) || perfil.edad < 1 || perfil.edad > 120 ||
      !Number.isInteger(perfil.minutos_disponibles) || perfil.minutos_disponibles < 5 || perfil.minutos_disponibles > 180 ||
      !['principiante', 'intermedio', 'avanzado'].includes(perfil.nivel_conocimiento) ||
      ![perfil.intereses, perfil.objetivo_lectura].every(t => t.length >= 3 && t.length <= 300)) {
    errorRuta.value = 'Completa correctamente todos los datos del perfil.'
    return
  }
  generandoRuta.value = true
  try {
    const respuesta = await fetch(API_RUTAS, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(perfil) })
    const datos = await leerRespuesta(respuesta)
    if (!Array.isArray(datos.etapas)) throw new Error('Formato de ruta inesperado.')
    await cargarLibros()
    rutaGenerada.value = datos
    perfilRutaGenerada.value = { ...perfil }
  } catch (e) {
    errorRuta.value = `No se pudo generar la ruta: ${e.message}`
  } finally {
    generandoRuta.value = false
  }
}

// Mi cuenta: sesiones de clientes
const API_CLIENTES = `${API_BASE}/api/clientes`
const cliente = ref(null)
const modoCuenta = ref('login')
const cuentaOcupada = ref(false)
const verificandoCliente = ref(true)
const mensajeCuenta = ref('')
const errorCuenta = ref(false)
const datosCuenta = ref({ nombre: '', apellido: '', correo: '', telefono: '', password: '' })

function cambiarModoCuenta(modo) {
  modoCuenta.value = modo
  datosCuenta.value.password = ''
  mensajeCuenta.value = ''
  errorCuenta.value = false
}

async function verificarCliente() {
  verificandoCliente.value = true
  try {
    const respuesta = await fetch(`${API_CLIENTES}/sesion`, { credentials: 'include', cache: 'no-store' })
    if (respuesta.status === 401 || respuesta.status === 403) {
      cliente.value = null
      return
    }
    const datos = await leerRespuesta(respuesta)
    cliente.value = datos.usuario?.rol === 'cliente' ? datos.usuario : null
    if (cliente.value) await cargarAprendizaje()
  } catch (e) {
    cliente.value = null
    errorCuenta.value = true
    mensajeCuenta.value = `No se pudo verificar la sesión: ${e.message}`
  } finally {
    verificandoCliente.value = false
  }
}

async function enviarCuenta() {
  if (cuentaOcupada.value || cargandoAdmin.value || ocupadoAprendizaje.value) return
  cuentaOcupada.value = true
  errorCuenta.value = false
  mensajeCuenta.value = ''
  const registro = modoCuenta.value === 'registro'
  const d = datosCuenta.value
  try {
    if (d.password.length < 8 || new TextEncoder().encode(d.password).length > 72) {
      throw new Error('La contraseña debe tener al menos 8 caracteres y un máximo de 72 bytes.')
    }
    const cuerpo = registro ? { nombre: d.nombre.trim(), apellido: d.apellido.trim(), correo: d.correo.trim(), telefono: d.telefono.trim(), password: d.password } : { correo: d.correo.trim(), password: d.password }
    const respuesta = await fetch(`${API_CLIENTES}/${registro ? 'registro' : 'login'}`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo)
    })
    const datos = await leerRespuesta(respuesta)
    if (registro) {
      modoCuenta.value = 'login'
      mensajeCuenta.value = 'Cuenta creada correctamente. Ahora inicia sesión.'
    } else {
      if (datos.usuario?.rol !== 'cliente') throw new Error('No se recibieron los datos del cliente.')
      cliente.value = datos.usuario
      administrador.value = null
      solicitudesAdmin.value = []
      mensajeAdmin.value = ''
      mensajeCuenta.value = 'Sesión iniciada correctamente.'
      await cargarAprendizaje()
    }
  } catch (e) {
    errorCuenta.value = true
    mensajeCuenta.value = e.message
  } finally {
    datosCuenta.value.password = ''
    cuentaOcupada.value = false
  }
}

async function cerrarSesionCliente() {
  if (cuentaOcupada.value) return
  cuentaOcupada.value = true
  errorCuenta.value = false
  mensajeCuenta.value = ''
  try {
    const respuesta = await fetch(`${API_CLIENTES}/logout`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}'
    })
    if (respuesta.status !== 401) await leerRespuesta(respuesta)
    cliente.value = null
    limpiarAprendizaje()
    datosCuenta.value = { nombre: '', apellido: '', correo: '', telefono: '', password: '' }
    modoCuenta.value = 'login'
    mensajeCuenta.value = 'Sesión cerrada correctamente.'
  } catch (e) {
    errorCuenta.value = true
    mensajeCuenta.value = e.message
  } finally {
    cuentaOcupada.value = false
  }
}


// Persistencia de rutas y progreso en PostgreSQL
const API_APRENDIZAJE = `${API_CLIENTES}/aprendizaje`
const rutasGuardadas = ref([])
const perfilGuardado = ref(null)
const perfilRutaGenerada = ref(null)
const ocupadoAprendizaje = ref(false)
const mensajeAprendizaje = ref('')
const errorAprendizaje = ref(false)
const avances = ref({})
let versionAprendizaje = 0
function limpiarAprendizaje() {
  versionAprendizaje++
  rutasGuardadas.value = []
  perfilGuardado.value = null
  perfilRutaGenerada.value = null
  rutaGenerada.value = null
  avances.value = {}
  mensajeAprendizaje.value = ''
  ocupadoAprendizaje.value = false
  errorAprendizaje.value = false
  perfilRuta.value = { edad: '', nivel_conocimiento: 'principiante', intereses: '', objetivo_lectura: '', minutos_disponibles: 20 }
  perfilLectura.value = { ...perfilRuta.value }
  recomendacionesPersonalizadas.value = []
  perfilConsultado.value = false
}
async function peticionAprendizaje(path, method = 'GET', body) {
  const respuesta = await fetch(`${API_APRENDIZAJE}${path}`, {
    method, credentials: 'include', cache: 'no-store',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  })
  if (respuesta.status === 401) {
    cliente.value = null
    limpiarAprendizaje()
    mensajeCuenta.value = 'Tu sesión ha expirado. Ingresa nuevamente.'
    errorCuenta.value = true
  }
  return leerRespuesta(respuesta)
}
async function recuperarAprendizaje(version) {
  const [p, rutas] = await Promise.all([peticionAprendizaje('/perfil'), peticionAprendizaje('/rutas')])
  if (!Array.isArray(rutas)) throw new Error('Formato de rutas inesperado.')
  if (version !== versionAprendizaje) return
  perfilGuardado.value = p.perfil || null
  rutasGuardadas.value = rutas
  avances.value = Object.fromEntries(rutas.flatMap(r => r.etapas.map(e => [e.id_detalle_ruta, Number(e.porcentaje_avance)])))
}
async function operarAprendizaje(accion) {
  if (!cliente.value || ocupadoAprendizaje.value) return
  const version = versionAprendizaje
  ocupadoAprendizaje.value = true
  mensajeAprendizaje.value = ''
  errorAprendizaje.value = false
  try { await accion(version) }
  catch (e) { if (version === versionAprendizaje) { errorAprendizaje.value = true; mensajeAprendizaje.value = e.message } }
  finally { if (version === versionAprendizaje) ocupadoAprendizaje.value = false }
}
function cargarAprendizaje() { return operarAprendizaje(recuperarAprendizaje) }
function usarPerfilGuardado() {
  if (!perfilGuardado.value) return
  const { edad, nivel_conocimiento, intereses, objetivo_lectura, minutos_disponibles } = perfilGuardado.value
  perfilRuta.value = { edad, nivel_conocimiento, intereses, objetivo_lectura, minutos_disponibles }
  rutaGenerada.value = null
  perfilRutaGenerada.value = null
  document.getElementById('rutas-aprendizaje')?.scrollIntoView({ behavior: 'smooth' })
}
function guardarRuta() {
  if (!perfilRutaGenerada.value || rutaGenerada.value?.guardada || etapasConStock.value.length < 2) return
  return operarAprendizaje(async version => {
    const datos = await peticionAprendizaje('/rutas', 'POST', perfilRutaGenerada.value)
    if (version !== versionAprendizaje) return
    rutaGenerada.value = { ...rutaGenerada.value, guardada: true }
    mensajeAprendizaje.value = datos.mensaje || 'Ruta guardada correctamente.'
    await recuperarAprendizaje(version)
    document.getElementById('mi-cuenta')?.scrollIntoView({ behavior: 'smooth' })
  })
}
function guardarAvance(ruta, etapa) {
  const valor = avances.value[etapa.id_detalle_ruta]
  if (valor === '' || !Number.isInteger(Number(valor)) || Number(valor) < 0 || Number(valor) > 100) {
    errorAprendizaje.value = true
    mensajeAprendizaje.value = 'Ingresa un porcentaje entero entre 0 y 100.'
    return
  }
  return operarAprendizaje(async version => {
    const datos = await peticionAprendizaje(`/rutas/${ruta.id_ruta}/etapas/${etapa.id_detalle_ruta}/progreso`, 'PATCH', { porcentaje_avance: Number(valor) })
    if (version !== versionAprendizaje) return
    etapa.porcentaje_avance = Number(datos.progreso.porcentaje_avance)
    ruta.estado = datos.estado
    mensajeAprendizaje.value = 'Avance guardado correctamente.'
    await recuperarAprendizaje(version)
  })
}
function avanceRuta(ruta) {
  return ruta.etapas.length ? Math.round(ruta.etapas.reduce((s,e) => s + Number(e.porcentaje_avance || 0), 0) / ruta.etapas.length) : 0
}
function libroEtapa(etapa) { return libros.value.find(l => String(l.id) === String(etapa.id_libro)) }

onMounted(() => {
  cargarLibros()
  verificarSesion()
  verificarCliente()
})
</script>

<template>
  <div class="pagina">
    <header class="encabezado">
      <h1>Librería Cristiana</h1>
      <p>Literatura que inspira, enseña y fortalece la fe</p>
    </header>

    <nav class="menu" aria-label="Navegación principal">
      <a href="#inicio">Inicio</a>
      <a href="#catalogo">Catálogo</a>
      <a href="#busqueda-semantica">Búsqueda inteligente</a>
      <a href="#recomendaciones">Recomendaciones</a>
      <a href="#recomendador-personalizado">Recomendador personalizado</a>
      <a href="#rutas-aprendizaje">Rutas de aprendizaje</a>
      <a href="#reservas">Reservas</a>
      <a href="#mi-cuenta">Mi cuenta</a>
      <a href="#administracion">Administración</a>
    </nav>

    <main id="inicio">
      <section class="bienvenida">
        <h2>Bienvenidos a nuestra Librería Cristiana</h2>
        <p>
          Descubre libros cristianos, explora diferentes temáticas
          y encuentra lecturas para tu crecimiento espiritual.
        </p>

        <form class="buscador" @submit.prevent="buscarLibros">
          <input
            v-model="busqueda"
            type="search"
            placeholder="Buscar por título, autor o temática"
            aria-label="Buscar libros"
          />
          <button type="submit">Buscar</button>
        </form>
      </section>

      <section id="catalogo" class="seccion">
        <div class="titulo-seccion">
          <h2>Catálogo de libros</h2>
          <span>{{ librosFiltrados.length }} libro(s)</span>
        </div>

        <div class="filtros">
          <label for="tema">Filtrar por temática:</label>
          <select id="tema" v-model="temaSeleccionado">
            <option v-for="tema in temas" :key="tema" :value="tema">
              {{ tema }}
            </option>
          </select>
        </div>

        <p v-if="cargando">Cargando libros desde PostgreSQL...</p>

        <div v-else-if="error" class="aviso-error" role="alert">
          <p>{{ error }}</p>
          <button type="button" @click="cargarLibros">Reintentar</button>
        </div>

        <p v-else-if="librosFiltrados.length === 0">
          No se encontraron libros.
        </p>

        <div v-else class="cuadricula">
          <article
            v-for="libro in librosFiltrados"
            :key="libro.id"
            class="tarjeta"
          >
            <div class="portada">
              <img
                v-if="libro.imagen"
                :src="libro.imagen"
                :alt="`Portada de ${libro.titulo}`"
              />
              <span v-else aria-hidden="true">📖</span>
            </div>

            <div class="contenido-tarjeta">
              <span class="tematica">{{ libro.tema }}</span>
              <h3>{{ libro.titulo }}</h3>
              <p v-if="libro.autor"><strong>Autor:</strong> {{ libro.autor }}</p>
              <p>{{ libro.descripcion }}</p>
              <strong class="precio">{{ formatoPrecio(libro.precio) }}</strong>
              <span class="stock" :class="libro.stock > 0 ? 'stock-disponible' : 'stock-agotado'">
                {{ libro.stock > 0 ? `Disponible: ${libro.stock} unidades` : 'Agotado' }}
              </span>
              <button type="button" :disabled="!(libro.stock > 0)" @click="elegirReserva(libro)">
                {{ libro.stock > 0 ? 'Me interesa reservar' : 'Sin stock' }}
              </button>
            </div>
          </article>
        </div>
      </section>

      <section id="busqueda-semantica" class="seccion seccion-semantica">
        <span class="etiqueta-semantica">Búsqueda semántica</span>
        <h2>Búsqueda inteligente de libros</h2>
        <p>Cuéntanos qué deseas aprender o fortalecer en tu vida espiritual.
          No necesitas conocer el título ni el autor del libro.</p>
        <form class="formulario-semantico" @submit.prevent="buscarSemantica">
          <label for="consulta-semantica">¿Qué te gustaría aprender?</label>
          <textarea id="consulta-semantica" v-model="consultaSemantica"
            rows="3" maxlength="200" :disabled="buscandoSemantica"
            placeholder="Ejemplo: Quiero aprender a comunicarme con Dios"></textarea>
          <small>{{ consultaSemantica.length }}/200 caracteres</small>
          <button type="submit" :disabled="buscandoSemantica">
            {{ buscandoSemantica ? 'Buscando libros relacionados...' : 'Buscar libros relacionados' }}
          </button>
        </form>
        <p><strong>Prueba con una de estas consultas:</strong></p>
        <div class="ejemplos-semanticos">
          <button v-for="ejemplo in ejemplosSemanticos" :key="ejemplo" type="button"
            :disabled="buscandoSemantica" @click="consultaSemantica = ejemplo">{{ ejemplo }}</button>
        </div>
        <p v-if="buscandoSemantica" class="resultado" role="status">Analizando tu consulta. La primera búsqueda puede tardar mientras se carga el modelo.</p>
        <p v-if="errorSemantica" class="aviso-error resultado" role="alert">{{ errorSemantica }}</p>
        <div v-if="consultaRealizada" aria-live="polite">
          <h3>Resultados para: «{{ consultaRealizada }}»</h3>
          <p v-if="!resultadosConStock.length">No se encontraron libros relacionados.</p>
          <template v-else>
            <p>{{ resultadosConStock.length }} libro(s), ordenados por similitud semántica. El puntaje no representa una probabilidad de acierto.</p>
            <div class="cuadricula">
              <article v-for="(libro, indice) in resultadosConStock" :key="libro.id" class="tarjeta">
                <div class="portada">
                  <img v-if="libro.imagen" :src="libro.imagen" :alt="`Portada de ${libro.titulo}`" />
                  <span v-else aria-hidden="true">📖</span>
                </div>
                <div class="contenido-tarjeta">
                  <span v-if="indice === 0" class="etiqueta-semantica">Mayor similitud</span>
                  <span class="tematica">{{ libro.tema }}</span>
                  <h3>{{ libro.titulo }}</h3>
                  <p v-if="libro.autor"><strong>Autor:</strong> {{ libro.autor }}</p>
                  <p>{{ libro.descripcion }}</p>
                  <small v-if="Number.isFinite(libro.similitud)">Similitud: {{ libro.similitud.toFixed(4) }}</small>
                  <strong class="precio">{{ formatoPrecio(libro.precio) }}</strong>
                  <span class="stock" :class="libro.stock > 0 ? 'stock-disponible' : 'stock-agotado'">
                    {{ libro.stock > 0 ? `Disponible: ${libro.stock} unidades` : 'Agotado' }}
                  </span>
                  <button type="button" :disabled="!(libro.stock > 0) || cargando || !!error" @click="elegirReserva(libro)">
                    {{ libro.stock > 0 ? 'Me interesa reservar' : 'Sin stock' }}
                  </button>
                </div>
              </article>
            </div>
          </template>
        </div>
      </section>

      <section id="recomendaciones" class="seccion">
        <h2>Recomendaciones de lectura</h2>
        <p>
          Selecciona un interés para recibir una recomendación
          basada en los libros disponibles.
        </p>

        <div class="opciones">
          <button type="button" @click="recomendar('orar')">
            Quiero aprender a orar
          </button>
          <button type="button" @click="recomendar('fe')">
            Quiero fortalecer mi fe
          </button>
          <button type="button" @click="recomendar('crecer')">
            Quiero crecer espiritualmente
          </button>
          <button type="button" @click="recomendar('misiones')">
            Me interesan las misiones
          </button>
        </div>

        <p v-if="recomendacion" class="resultado" role="status">
          {{ recomendacion }}
        </p>
      </section>

      <section id="recomendador-personalizado" class="seccion seccion-semantica">
        <div class="cabecera-perfil">
          <span class="etiqueta-semantica">Recomendador personalizado</span>
          <h2>Tu guía de lectura cristiana</h2>
          <p>Encuentra libros adecuados para tus intereses, conocimientos y objetivos de lectura.</p>
        </div>
        <form class="formulario-perfil" @submit.prevent="recomendarPersonalizado">
          <fieldset :disabled="consultandoPerfil">
            <div class="campos-perfil">
              <div>
                <label for="perfil-edad">Edad (años)</label>
                <input id="perfil-edad" v-model.number="perfilLectura.edad" type="number" min="1" max="120" step="1" required placeholder="Ejemplo: 25" />
              </div>
              <div>
                <label for="perfil-nivel">Nivel de conocimiento bíblico</label>
                <select id="perfil-nivel" v-model="perfilLectura.nivel_conocimiento" required>
                  <option value="principiante">Principiante</option>
                  <option value="intermedio">Intermedio</option>
                  <option value="avanzado">Avanzado</option>
                </select>
              </div>
              <div class="campo-completo">
                <label for="perfil-intereses">¿Cuáles son tus intereses?</label>
                <input id="perfil-intereses" v-model="perfilLectura.intereses" type="text" minlength="3" maxlength="300" required placeholder="Ejemplo: Oración y vida espiritual" />
              </div>
              <div class="campo-completo">
                <label for="perfil-objetivo">¿Qué te gustaría aprender?</label>
                <textarea id="perfil-objetivo" v-model="perfilLectura.objetivo_lectura" rows="3" minlength="3" maxlength="300" required placeholder="Ejemplo: Quiero aprender a comunicarme con Dios"></textarea>
              </div>
              <div class="campo-completo">
                <label for="perfil-minutos">Tiempo disponible de lectura diaria (minutos)</label>
                <input id="perfil-minutos" v-model.number="perfilLectura.minutos_disponibles" type="number" min="5" max="180" step="1" required />
              </div>
            </div>
            <button type="submit" :disabled="consultandoPerfil">{{ consultandoPerfil ? 'Analizando tu perfil...' : 'Obtener recomendaciones personalizadas' }}</button>
          </fieldset>
        </form>
        <p v-if="consultandoPerfil" class="resultado" role="status">Analizando tus intereses y objetivos. La primera consulta puede tardar mientras se carga el modelo.</p>
        <p v-if="errorPerfil" class="aviso-error resultado" role="alert">{{ errorPerfil }}</p>
        <div v-if="perfilConsultado" aria-live="polite">
          <h3>Tus recomendaciones personalizadas</h3>
          <p v-if="!recomendacionesConStock.length">No encontramos libros compatibles. Puedes ajustar tus intereses, nivel o tiempo disponible y volver a consultar.</p>
          <template v-else>
            <p>{{ recomendacionesConStock.length }} libro(s) compatibles con el perfil consultado, ordenados por similitud semántica. El puntaje no representa una probabilidad de acierto.</p>
            <div class="cuadricula">
              <article v-for="(libro, indice) in recomendacionesConStock" :key="libro.id" class="tarjeta">
                <div class="portada">
                  <img v-if="libro.imagen" :src="libro.imagen" :alt="`Portada de ${libro.titulo}`" />
                  <span v-else aria-hidden="true">📖</span>
                </div>
                <div class="contenido-tarjeta">
                  <span v-if="indice === 0" class="etiqueta-semantica">Mayor similitud</span>
                  <span class="tematica">{{ libro.tema }}</span>
                  <h3>{{ libro.titulo }}</h3>
                  <p v-if="libro.autor"><strong>Autor:</strong> {{ libro.autor }}</p>
                  <p>{{ libro.descripcion }}</p>
                  <div class="detalle-perfil">
                    <strong>¿Por qué te recomendamos este libro?</strong>
                    <p>{{ libro.motivo }}</p>
                    <small v-if="Number.isFinite(libro.similitud)">Similitud: {{ libro.similitud.toFixed(4) }}</small>
                  </div>
                  <strong class="precio">{{ formatoPrecio(libro.precio) }}</strong>
                  <span class="stock" :class="libro.stock > 0 ? 'stock-disponible' : 'stock-agotado'">{{ libro.stock > 0 ? `Disponible: ${libro.stock} unidades` : 'Agotado' }}</span>
                  <button type="button" :disabled="!(libro.stock > 0) || cargando || !!error" @click="elegirReserva(libro)">{{ libro.stock > 0 ? 'Me interesa reservar' : 'Sin stock' }}</button>
                </div>
              </article>
            </div>
          </template>
        </div>
      </section>

      <section id="rutas-aprendizaje" class="seccion seccion-semantica">
        <div class="cabecera-perfil">
          <span class="etiqueta-semantica">Rutas de aprendizaje</span>
          <h2>Tu camino de crecimiento espiritual</h2>
          <p>Recibe una secuencia de lecturas según tus objetivos, conocimientos y tiempo disponible.</p>
        </div>
        <button class="copiar-perfil" type="button" :disabled="generandoRuta" @click="copiarPerfilRuta">Usar datos del recomendador personalizado</button>
        <form class="formulario-perfil" @submit.prevent="generarRuta">
          <fieldset :disabled="generandoRuta">
            <div class="campos-perfil">
              <div>
                <label for="ruta-edad">Edad (años)</label>
                <input id="ruta-edad" v-model.number="perfilRuta.edad" type="number" min="1" max="120" step="1" required placeholder="Ejemplo: 25" />
              </div>
              <div>
                <label for="ruta-nivel">Nivel de conocimiento bíblico</label>
                <select id="ruta-nivel" v-model="perfilRuta.nivel_conocimiento" required>
                  <option value="principiante">Principiante</option>
                  <option value="intermedio">Intermedio</option>
                  <option value="avanzado">Avanzado</option>
                </select>
              </div>
              <div class="campo-completo">
                <label for="ruta-intereses">¿Cuáles son tus intereses?</label>
                <input id="ruta-intereses" v-model="perfilRuta.intereses" type="text" minlength="3" maxlength="300" required placeholder="Ejemplo: Oración y vida espiritual" />
              </div>
              <div class="campo-completo">
                <label for="ruta-objetivo">¿Qué te gustaría aprender?</label>
                <textarea id="ruta-objetivo" v-model="perfilRuta.objetivo_lectura" rows="3" minlength="3" maxlength="300" required placeholder="Ejemplo: Quiero aprender a comunicarme con Dios"></textarea>
              </div>
              <div class="campo-completo">
                <label for="ruta-minutos">Tiempo disponible de lectura diaria (minutos)</label>
                <input id="ruta-minutos" v-model.number="perfilRuta.minutos_disponibles" type="number" min="5" max="180" step="1" required />
              </div>
            </div>
            <button type="submit" :disabled="generandoRuta">{{ generandoRuta ? 'Generando tu ruta...' : 'Generar mi ruta de aprendizaje' }}</button>
          </fieldset>
        </form>
        <p v-if="generandoRuta" class="resultado" role="status">Analizando tu perfil y organizando las etapas de lectura...</p>
        <p v-if="errorRuta" class="aviso-error resultado" role="alert">{{ errorRuta }}</p>
        <div v-if="rutaGenerada" aria-live="polite">
          <h3>{{ rutaGenerada.titulo }}</h3>
          <div class="resumen-ruta">
            <p><strong>Objetivo:</strong> {{ rutaGenerada.objetivo_aprendizaje }}</p>
            <p><strong>Nivel inicial:</strong> {{ rutaGenerada.nivel_inicial }}</p>
            <p><strong>Tiempo diario:</strong> {{ rutaGenerada.minutos_diarios }} minutos</p>
            <p><strong>Etapas:</strong> {{ etapasConStock.length }}</p>
          </div>
          <p class="resultado">{{ rutaGenerada.mensaje }}</p>
          <ol v-if="etapasConStock.length" class="lista-ruta">
            <li v-for="etapa in etapasConStock" :key="etapa.id" class="etapa-ruta">
              <span class="numero-etapa">{{ etapa.orden }}</span>
              <div class="contenido-etapa">
                <span class="tematica">Etapa {{ etapa.orden }} · {{ etapa.nivel_lectura }}</span>
                <h3>{{ etapa.titulo }}</h3>
                <p v-if="etapa.autor || etapa.nombre_autor"><strong>Autor:</strong> {{ etapa.autor || etapa.nombre_autor }}</p>
                <p><strong>Objetivo:</strong> {{ etapa.objetivo_etapa }}</p>
                <p>{{ etapa.descripcion }}</p>
                <div class="detalle-perfil"><strong>¿Por qué este libro?</strong><p>{{ etapa.motivo_recomendacion }}</p></div>
                <p><strong>Lectura sugerida:</strong> {{ etapa.minutos_sugeridos }} minutos diarios</p>
                <strong class="precio">{{ formatoPrecio(etapa.precio) }}</strong>
                <span class="stock" :class="etapa.stock > 0 ? 'stock-disponible' : 'stock-agotado'">{{ etapa.stock > 0 ? `Disponible: ${etapa.stock} unidades` : 'Agotado' }}</span>
                <button type="button" :disabled="!(etapa.stock > 0) || cargando || !!error" @click="elegirReserva(etapa)">{{ etapa.stock > 0 ? 'Me interesa reservar' : 'Sin stock' }}</button>
              </div>
            </li>
          </ol>
          <div class="resumen-ruta">
            <p v-if="rutaGenerada.guardada">Ruta guardada en tu cuenta.</p>
            <template v-else-if="cliente">
              <p>Guarda tu perfil y una ruta calculada nuevamente por el servidor.</p>
              <button type="button" :disabled="ocupadoAprendizaje || generandoRuta || etapasConStock.length < 2" @click="guardarRuta">{{ ocupadoAprendizaje ? 'Guardando...' : 'Guardar perfil y ruta' }}</button>
            </template>
            <p v-else>Para guardar tu ruta, <a href="#mi-cuenta">inicia sesión en tu cuenta</a>.</p>
            <p v-if="mensajeAprendizaje" role="status" :class="errorAprendizaje ? 'aviso-error resultado' : 'resultado'">{{ mensajeAprendizaje }}</p>
          </div>
        </div>
      </section>

      <section id="reservas" class="seccion">
        <h2>Reserva de libros</h2>
        <p>Selecciona un libro y completa tus datos para solicitar una reserva.</p>

        <p v-if="libroReserva" class="seleccion">
          Libro seleccionado: <strong>{{ libroReserva.titulo }}</strong>
        </p>
        <p v-else>Primero selecciona un libro del catálogo.</p>

        <form class="formulario" @submit.prevent="enviarInteres">
          <label for="nombre">Nombre</label>
          <input
            id="nombre"
            v-model="nombreReserva"
            type="text"
            placeholder="Tu nombre"
            required
          />

          <label for="contacto">Correo electrónico o teléfono</label>
          <input
            id="contacto"
            v-model="contactoReserva"
            type="text"
            placeholder="Tu contacto"
            required
          />

          <button
            type="submit"
            :disabled="!libroReserva || enviandoReserva"
          >
            {{ enviandoReserva ? 'Registrando...' : 'Enviar solicitud de reserva' }}
          </button>
        </form>

        <p
          v-if="mensajeReserva"
          :class="errorReserva ? 'aviso-error resultado' : 'resultado'"
          role="status"
        >
          {{ mensajeReserva }}
        </p>

        <small>
  Las solicitudes de reserva están sujetas a disponibilidad.
  El inventario se actualizará automáticamente una vez que
  el administrador confirme la solicitud.
  Utiliza datos ficticios durante las pruebas.
</small>
      </section>

      <section id="mi-cuenta" class="seccion seccion-semantica">
        <div class="cabecera-perfil">
          <h2>Mi cuenta</h2>
          <p>Tu espacio personal en la Librería Cristiana.</p>
        </div>
        <p v-if="verificandoCliente">Verificando sesión...</p>
        <template v-else-if="!cliente">
          <div class="opciones-cuenta">
            <button type="button" :disabled="cuentaOcupada" :class="{ 'boton-secundario': modoCuenta !== 'login' }" @click="cambiarModoCuenta('login')">Iniciar sesión</button>
            <button type="button" :disabled="cuentaOcupada" :class="{ 'boton-secundario': modoCuenta !== 'registro' }" @click="cambiarModoCuenta('registro')">Crear cuenta</button>
          </div>
          <form class="formulario" @submit.prevent="enviarCuenta">
            <template v-if="modoCuenta === 'registro'">
              <label for="cuenta-nombre">Nombre</label>
              <input id="cuenta-nombre" v-model="datosCuenta.nombre" maxlength="50" autocomplete="given-name" required />
              <label for="cuenta-apellido">Apellido</label>
              <input id="cuenta-apellido" v-model="datosCuenta.apellido" maxlength="50" autocomplete="family-name" required />
              <label for="cuenta-telefono">Teléfono (opcional)</label>
              <input id="cuenta-telefono" v-model="datosCuenta.telefono" type="tel" maxlength="20" autocomplete="tel" />
            </template>
            <label for="cuenta-correo">Correo electrónico</label>
            <input id="cuenta-correo" v-model="datosCuenta.correo" type="email" autocomplete="username" required />
            <label for="cuenta-password">Contraseña</label>
            <input id="cuenta-password" v-model="datosCuenta.password" type="password" minlength="8" maxlength="72" :autocomplete="modoCuenta === 'registro' ? 'new-password' : 'current-password'" required />
            <button type="submit" :disabled="cuentaOcupada || cargandoAdmin">{{ cuentaOcupada ? 'Procesando...' : modoCuenta === 'registro' ? 'Registrarme' : 'Ingresar a mi cuenta' }}</button>
          </form>
        </template>
        <template v-else>
          <div class="barra-admin">
            <h3>Bienvenido, {{ cliente.nombre }}</h3>
            <button type="button" class="boton-secundario" :disabled="cuentaOcupada || ocupadoAprendizaje" @click="cerrarSesionCliente">Cerrar sesión</button>
          </div>
          <div class="resumen-ruta">
            <p><strong>Nombre:</strong> {{ cliente.nombre }} {{ cliente.apellido }}</p>
            <p><strong>Correo:</strong> {{ cliente.correo }}</p>
            <p><strong>Teléfono:</strong> {{ cliente.telefono || 'No registrado' }}</p>
          </div>
          <h3>Mi aprendizaje</h3>
          <div v-if="perfilGuardado" class="resumen-ruta">
            <h4>Mi perfil de lectura guardado</h4>
            <p>{{ perfilGuardado.nivel_conocimiento }} · {{ perfilGuardado.minutos_disponibles }} minutos diarios</p>
            <p><strong>Intereses:</strong> {{ perfilGuardado.intereses }}</p>
            <p><strong>Objetivo:</strong> {{ perfilGuardado.objetivo_lectura }}</p>
            <button type="button" :disabled="ocupadoAprendizaje || generandoRuta" @click="usarPerfilGuardado">Usar mi perfil guardado</button>
          </div>
          <button type="button" :disabled="ocupadoAprendizaje" @click="cargarAprendizaje">Actualizar mis rutas</button>
          <p v-if="ocupadoAprendizaje" role="status">Procesando aprendizaje...</p>
          <p v-if="mensajeAprendizaje" role="status" :class="errorAprendizaje ? 'aviso-error resultado' : 'resultado'">{{ mensajeAprendizaje }}</p>
          <p v-if="!ocupadoAprendizaje && !rutasGuardadas.length">No tienes rutas guardadas.</p>
          <article v-for="ruta in rutasGuardadas" :key="ruta.id_ruta" class="resumen-ruta ruta-guardada">
            <h3>{{ ruta.titulo }} · N.º {{ ruta.id_ruta }}</h3>
            <p>{{ ruta.objetivo_aprendizaje }}</p>
            <p>{{ ruta.nivel_inicial }} · {{ ruta.minutos_diarios }} minutos diarios · {{ ruta.estado }}</p>
            <label :for="`avance-ruta-${ruta.id_ruta}`">Avance total: {{ avanceRuta(ruta) }} %</label>
            <progress :id="`avance-ruta-${ruta.id_ruta}`" :value="avanceRuta(ruta)" max="100"></progress>
            <ol class="lista-ruta">
              <li v-for="etapa in ruta.etapas" :key="etapa.id_detalle_ruta" class="etapa-ruta">
                <div class="contenido-etapa">
                  <h4>{{ etapa.orden }}. {{ etapa.titulo }}</h4>
                  <p>{{ etapa.objetivo_etapa }}</p>
                  <p>{{ etapa.motivo_recomendacion }}</p>
                  <p>{{ etapa.minutos_sugeridos }} minutos diarios</p>
                  <label :for="`avance-${etapa.id_detalle_ruta}`">Avance guardado: {{ etapa.porcentaje_avance }} %</label>
                  <progress :value="etapa.porcentaje_avance" max="100" :aria-label="`Avance de ${etapa.titulo}`"></progress>
                  <input :id="`avance-${etapa.id_detalle_ruta}`" v-model.number="avances[etapa.id_detalle_ruta]" type="number" min="0" max="100" step="1" :disabled="ocupadoAprendizaje || ruta.estado === 'cancelada'" />
                  <button type="button" :disabled="ocupadoAprendizaje || ruta.estado === 'cancelada'" @click="guardarAvance(ruta, etapa)">Guardar avance</button>
                  <button type="button" :disabled="cargando || !!error || !(libroEtapa(etapa)?.stock > 0)" @click="elegirReserva(libroEtapa(etapa))">{{ libroEtapa(etapa)?.stock > 0 ? 'Reservar libro' : 'No disponible' }}</button>
                </div>
              </li>
            </ol>
          </article>
          <a href="#rutas-aprendizaje">Ir a rutas de aprendizaje</a>
        </template>
        <p v-if="mensajeCuenta" :class="errorCuenta ? 'aviso-error resultado' : 'resultado'" role="status">{{ mensajeCuenta }}</p>
      </section>

      <!-- Panel administrativo -->
      <section id="administracion" class="seccion">
        <h2>Panel de administración</h2>

        <p v-if="verificandoSesion">
          Verificando sesión del administrador...
        </p>

        <template v-else-if="!administrador">
          <p>
            Acceso exclusivo para el administrador de la Librería Cristiana.
          </p>

          <form class="formulario" @submit.prevent="iniciarSesionAdmin">
            <label for="correo-admin">Correo del administrador</label>
            <input
              id="correo-admin"
              v-model="correoAdmin"
              type="email"
              autocomplete="off"
              placeholder="Correo electrónico"
              required
            />

            <label for="password-admin">Contraseña</label>
            <input
              id="password-admin"
              v-model="passwordAdmin"
              type="password"
              autocomplete="new-password"
              placeholder="Contraseña"
              required
            />

            <button type="submit" :disabled="cargandoAdmin">
              {{ cargandoAdmin ? 'Ingresando...' : 'Iniciar sesión' }}
            </button>
          </form>
        </template>

        <template v-else>
          <div class="barra-admin">
            <div>
              <p>
                Bienvenido,
                <strong>{{ administrador.nombre }}</strong>
              </p>
              <small>Rol: {{ administrador.rol }}</small>
            </div>

            <button
              type="button"
              class="boton-secundario"
              @click="cerrarSesionAdmin"
            >
              Cerrar sesión
            </button>
          </div>

          <div class="resumen-admin">
            <div class="dato-admin">
              <strong>{{ solicitudesAdmin.length }}</strong>
              <span>Solicitudes totales</span>
            </div>

            <div class="dato-admin">
              <strong>{{ solicitudesPendientes }}</strong>
              <span>Solicitudes pendientes</span>
            </div>
          </div>

          <div class="barra-admin">
            <h3>Solicitudes de reserva</h3>
            <button
              type="button"
              :disabled="cargandoAdmin"
              @click="cargarSolicitudes"
            >
              {{ cargandoAdmin ? 'Actualizando...' : 'Actualizar lista' }}
            </button>
          </div>

          <p v-if="cargandoAdmin">Consultando solicitudes...</p>

          <p v-else-if="solicitudesAdmin.length === 0">
            No hay solicitudes registradas.
          </p>

          <div v-else class="tabla-contenedor">
            <table class="tabla-reservas">
              <thead>
                <tr>
                  <th>N.º</th>
                  <th>Libro</th>
                  <th>Cliente</th>
                  <th>Contacto</th>
                  <th>Fecha</th>
                  <th>Estado</th>
                  <th>Acciones</th>
                </tr>
              </thead>

              <tbody>
                <tr
                  v-for="solicitud in solicitudesAdmin"
                  :key="solicitud.id_solicitud"
                >
                  <td>{{ solicitud.id_solicitud }}</td>
                  <td>{{ solicitud.libro || solicitud.id_libro }}</td>
                  <td>{{ solicitud.nombre_cliente }}</td>
                  <td>{{ solicitud.contacto_cliente }}</td>
                  <td>{{ formatoFecha(solicitud.fecha_solicitud) }}</td>

                  <td>
                    <span
                      class="estado"
                      :class="`estado-${solicitud.estado}`"
                    >
                      {{ solicitud.estado }}
                    </span>
                  </td>

                  <td>
                    <div class="acciones">
                      <button
                        v-if="solicitud.estado === 'pendiente'"
                        type="button"
                        :disabled="procesandoId !== null"
                        @click="cambiarEstado(solicitud, 'confirmada')"
                      >
                        Confirmar
                      </button>

                      <button
                        v-if="solicitud.estado === 'pendiente'"
                        type="button"
                        class="boton-cancelar"
                        :disabled="procesandoId !== null"
                        @click="cambiarEstado(solicitud, 'cancelada')"
                      >
                        Cancelar
                      </button>

                      <span v-if="solicitud.estado !== 'pendiente'">
                        Gestionada
                      </span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>

        <p
          v-if="mensajeAdmin"
          :class="errorAdmin ? 'aviso-error resultado' : 'resultado'"
          role="status"
        >
          {{ mensajeAdmin }}
        </p>
      </section>
    </main>

    <footer>
      <p>Proyecto de Título - Librería Cristiana</p>
    </footer>
  </div>
</template>

<style scoped>
.pagina {
  min-height: 100vh;
  background: #f7f5ef;
  color: #333;
  font-family: Arial, sans-serif;
}

.encabezado {
  background: #254735;
  color: white;
  text-align: center;
  padding: 35px 20px;
}

.encabezado h1 {
  margin: 0 0 12px;
  font-size: 2.3rem;
}

.encabezado p {
  margin: 0;
}

.menu {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 25px;
  background: #d8c7a0;
  padding: 15px;
}

.menu a {
  color: #254735;
  text-decoration: none;
  font-weight: bold;
}

.menu a:hover {
  text-decoration: underline;
}

main {
  max-width: 1100px;
  margin: auto;
  padding: 25px;
}

.bienvenida {
  text-align: center;
  padding: 35px 15px;
}

h2, h3 {
  color: #254735;
}

.bienvenida p {
  line-height: 1.7;
  max-width: 850px;
  margin: 18px auto;
}

.buscador {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 25px;
}

.buscador input {
  width: 350px;
  max-width: 100%;
  padding: 12px;
  border: 1px solid #bbb;
  border-radius: 5px;
  background: white;
  color: #333;
}

button {
  padding: 12px 18px;
  background: #254735;
  color: white;
  border: 0;
  border-radius: 5px;
  cursor: pointer;
  font: inherit;
}

button:hover {
  background: #37634b;
}

button:disabled {
  opacity: .55;
  cursor: not-allowed;
}

.seccion {
  background: white;
  padding: 26px;
  margin-bottom: 22px;
  border-radius: 10px;
  scroll-margin-top: 15px;
}

.titulo-seccion {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 15px;
  flex-wrap: wrap;
}

.titulo-seccion h2 {
  margin: 0 0 12px;
}

.filtros {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin: 16px 0 22px;
}

.filtros select {
  padding: 10px;
  border: 1px solid #ccc;
  border-radius: 5px;
  background: white;
  color: #333;
  min-width: 175px;
}

.cuadricula {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 18px;
}

.tarjeta {
  border: 1px solid #e7e2d7;
  border-radius: 9px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.portada {
  height: 115px;
  background: #e9e2d2;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 48px;
}

.portada img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.contenido-tarjeta {
  padding: 17px;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
}

.tematica {
  color: #37634b;
  font-size: .85rem;
  font-weight: bold;
}

.tarjeta h3 {
  margin: 0;
  font-size: 1.1rem;
  line-height: 1.35;
}

.tarjeta p {
  margin: 0;
  line-height: 1.5;
  flex: 1;
}

.precio {
  font-size: 1.1rem;
  color: #254735;
}

.stock {
  display: block;
  padding: 8px 10px;
  border-radius: 5px;
  font-size: .85rem;
  font-weight: bold;
  text-align: center;
}

.stock-disponible {
  background: #d9efdf;
  color: #205b30;
}

.stock-agotado {
  background: #f5d9d9;
  color: #8c2525;
}

.tarjeta button {
  width: 100%;
}

.opciones {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
  gap: 10px;
  margin-top: 18px;
}

.resultado {
  padding: 14px;
  background: #f1f5ed;
  border-left: 4px solid #254735;
  border-radius: 4px;
  margin-top: 18px;
}

.seleccion {
  background: #f7f5ef;
  padding: 12px;
  border-radius: 5px;
}

.formulario {
  display: grid;
  gap: 10px;
  max-width: 460px;
  margin: 20px 0;
}

.formulario input {
  padding: 12px;
  border: 1px solid #bbb;
  border-radius: 5px;
  font: inherit;
}

.formulario button {
  margin-top: 6px;
}

.aviso-error {
  color: #8c2525;
}

/* Administración */
.barra-admin {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 15px;
  margin: 20px 0;
}

.barra-admin h3 {
  margin: 0;
}

.boton-secundario {
  background: #666;
}

.boton-cancelar {
  background: #9d3535;
}

.boton-cancelar:hover {
  background: #7b2929;
}

.resumen-admin {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 15px;
  margin: 20px 0;
}

.dato-admin {
  padding: 20px;
  background: #f1f5ed;
  border: 1px solid #dce7d7;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dato-admin strong {
  font-size: 2rem;
  color: #254735;
}

.tabla-contenedor {
  overflow-x: auto;
  margin-top: 20px;
}

.tabla-reservas {
  width: 100%;
  border-collapse: collapse;
  min-width: 850px;
  font-size: .9rem;
}

.tabla-reservas th,
.tabla-reservas td {
  padding: 12px;
  text-align: left;
  border-bottom: 1px solid #ddd;
  vertical-align: middle;
}

.tabla-reservas th {
  background: #254735;
  color: white;
}

.tabla-reservas tbody tr:hover {
  background: #f7f5ef;
}

.estado {
  display: inline-block;
  padding: 6px 10px;
  border-radius: 20px;
  font-weight: bold;
  text-transform: capitalize;
}

.estado-pendiente {
  background: #fff0c2;
  color: #765500;
}

.estado-confirmada {
  background: #d9efdf;
  color: #205b30;
}

.estado-cancelada {
  background: #f5d9d9;
  color: #8c2525;
}

.acciones {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.acciones button {
  padding: 8px 12px;
  font-size: .85rem;
}

footer {
  text-align: center;
  background: #254735;
  color: white;
  padding: 15px;
}

/* Búsqueda inteligente */
.seccion-semantica { border: 1px solid #dce7d7; }
.etiqueta-semantica { align-self: flex-start; display: inline-block; background: #e6efe5; color: #254735; padding: 5px 10px; border-radius: 5px; font-size: .85rem; font-weight: bold; }
.formulario-semantico { display: grid; gap: 10px; margin: 20px 0; }
.formulario-semantico label { font-weight: bold; }
.formulario-semantico textarea { box-sizing: border-box; width: 100%; padding: 12px; border: 1px solid #bbb; border-radius: 5px; background: white; color: #333; font: inherit; resize: vertical; }
.formulario-semantico small { text-align: right; color: #555; }
.ejemplos-semanticos { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
.ejemplos-semanticos button { background: #f1f5ed; color: #254735; border: 1px solid #dce7d7; text-align: left; }
.ejemplos-semanticos button:hover { background: #dce7d7; }

/* Recomendador personalizado */
.cabecera-perfil { background: #254735; color: white; padding: 22px; border-radius: 8px; }
.cabecera-perfil h2 { color: white; margin: 12px 0; }
.cabecera-perfil p { margin-bottom: 0; line-height: 1.5; }
.formulario-perfil { margin: 22px 0; }
.formulario-perfil fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
.campos-perfil { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.campos-perfil > div { display: grid; gap: 8px; }
.campos-perfil label { font-weight: bold; }
.campo-completo { grid-column: 1 / -1; }
.campos-perfil input, .campos-perfil select, .campos-perfil textarea { box-sizing: border-box; width: 100%; min-width: 0; padding: 12px; border: 1px solid #bbb; border-radius: 5px; background: white; color: #333; font: inherit; }
.campos-perfil textarea { resize: vertical; }
.formulario-perfil button { width: 100%; margin-top: 18px; }
.detalle-perfil { background: #f1f5ed; padding: 12px; border-radius: 5px; font-size: .9rem; line-height: 1.5; }
.detalle-perfil p { margin: 8px 0; }
@media (max-width: 600px) { .campos-perfil { grid-template-columns: 1fr; } }

@media (max-width: 600px) {
  main {
    padding: 14px;
  }

  .seccion {
    padding: 18px;
  }

  .encabezado h1 {
    font-size: 1.9rem;
  }
}

/* Rutas de aprendizaje */
.copiar-perfil { margin-top: 18px; background: #e6efe5; color: #254735; }
.copiar-perfil:hover { background: #dce7d7; }
.resumen-ruta { background: #f7f5ef; padding: 16px; border-radius: 8px; }
.resumen-ruta p { margin: 8px 0; overflow-wrap: anywhere; }
.lista-ruta { list-style: none; padding: 0; display: grid; gap: 18px; }
.etapa-ruta { display: flex; gap: 16px; padding: 20px; border: 1px solid #dce7d7; border-radius: 9px; }
.numero-etapa { flex: 0 0 36px; height: 36px; display: grid; place-items: center; background: #254735; color: white; border-radius: 50%; font-weight: bold; }
.contenido-etapa { min-width: 0; flex: 1; display: grid; gap: 10px; overflow-wrap: anywhere; }
.contenido-etapa h3, .contenido-etapa p { margin: 0; line-height: 1.5; }
.contenido-etapa button { justify-self: start; }
@media (max-width: 600px) { .etapa-ruta { padding: 12px; gap: 10px; } }

.opciones-cuenta { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 20px; }
.ruta-guardada { margin: 18px 0; }
.ruta-guardada progress { display: block; width: 100%; accent-color: #254735; margin: 8px 0; }
.ruta-guardada input { width: 90px; padding: 8px; margin: 8px; }
.ruta-guardada button { margin: 5px; }
</style>
