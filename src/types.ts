export type EstadoEscaneo = 'Completado' | 'Procesando' | 'Revisión Manual' | 'Error OMR';

export type ModalidadInstancia = 'superior' | 'escolar';
export type EstadoSuscripcion = 'activa' | 'por_vencer' | 'vencida' | 'suspendida';

export interface InstanciaPublica {
  id: string;
  slug: string;
  nombre: string;
  nombre_app: string;
  subtitulo: string;
  modalidad: ModalidadInstancia;
  logo_url: string | null;
  color_primario: string;
  color_primario_hover: string;
  color_secundario: string;
  color_fondo: string;
  plan_nombre: string;
  suscripcion_activa: boolean;
  fecha_inicio: string | null;
  fecha_vencimiento: string | null;
  dias_alerta_vencimiento: number;
  es_default: boolean;
  estado_suscripcion: EstadoSuscripcion;
  dias_restantes: number | null;
  en_alerta: boolean;
}

export interface UsoInstancia {
  usuarios: number;
  max_usuarios?: number | null;
  pruebas: number;
  alumnos?: number;
  revisiones_mes: number;
  max_revisiones_mes?: number | null;
  revisiones_total?: number;
}

export interface InstanciaAdminItem extends InstanciaPublica {
  max_usuarios: number | null;
  max_revisiones_mes: number | null;
  contacto_nombre: string | null;
  contacto_email: string | null;
  notas_admin: string | null;
  creado_en: string;
  actualizado_en: string;
  uso: {
    usuarios: number;
    pruebas: number;
    alumnos: number;
    revisiones_mes: number;
    revisiones_total: number;
  };
}

export interface EscaneoItem {
  id: string;
  prueba: string;
  curso: string;
  fecha: string;
  estado: EstadoEscaneo;
  alumnosCount: number;
  puntajeTotal: number;
  nivelExigencia: number;
  promedioNotas?: number;
  hojasConAlerta?: number;
}

export interface Prueba {
  id: string;
  titulo: string;
  asignatura: string;
  curso: string;
  preguntasCount: number;
  puntajeTotal: number;
  nivelExigencia: number;
  fechaCreacion: string;
}

export interface AlumnoResultado {
  rut: string;
  nombre: string;
  puntaje: number;
  nota: number;
  respuestasCorrectas: number;
  estadoLectura: 'Óptima' | 'Revisada';
}
