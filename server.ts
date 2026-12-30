import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
dotenv.config();

console.log("🔗 URL DB ACTUAL:", process.env.DATABASE_URL ? process.env.DATABASE_URL.replace(/:[^:@]+@/, ':****@') : "NO HAY URL");

import { isDbConfigured, safeQuery, pool } from './db.ts';
import pg from 'pg';
const { Pool } = pg;

const app = express();
app.use(cors());

// Aumentamos el límite a 50 Megabytes para aceptar la planilla de alumnos
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

import fs from 'fs';
import path from 'path';

// Archivo de respaldo para persistencia entre reinicios si Neon no está conectado
const DB_BACKUP_FILE = path.join(process.cwd(), '.pruebas_db.json');

const cargarMemoria = (): Record<string, any> => {
  try {
    if (fs.existsSync(DB_BACKUP_FILE)) {
      const contenido = fs.readFileSync(DB_BACKUP_FILE, 'utf-8');
      return JSON.parse(contenido);
    }
  } catch (e) {
    console.warn('Nota: Creando nuevo almacenamiento local de pruebas');
  }
  return {};
};

const guardarMemoria = (data: Record<string, any>) => {
  try {
    fs.writeFileSync(DB_BACKUP_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Error guardando respaldo de pruebas:', e);
  }
};

const memoriaPruebas: Record<string, any> = cargarMemoria();

const calcularNotaBackend = (aciertos: number, total: number, exigenciaRaw: number): number => {
  if (total <= 0 || Number.isNaN(aciertos) || Number.isNaN(total) || Number.isNaN(exigenciaRaw)) {
    return 1.0;
  }
  const exigencia = exigenciaRaw > 1 ? exigenciaRaw / 100 : exigenciaRaw;
  const aciertosClamped = Math.max(0, Math.min(total, aciertos));

  if (exigencia <= 0) {
    return Math.round((4.0 + 3.0 * (aciertosClamped / total)) * 10) / 10;
  }
  if (exigencia >= 1) {
    return aciertosClamped >= total ? 7.0 : 1.0;
  }

  const puntajeAprobacion = total * exigencia;
  let notaCalculada: number;

  if (aciertosClamped < puntajeAprobacion) {
    notaCalculada = 1.0 + 3.0 * (aciertosClamped / puntajeAprobacion);
  } else {
    notaCalculada = 4.0 + 3.0 * ((aciertosClamped - puntajeAprobacion) / (total - puntajeAprobacion));
  }

  const notaLimitada = Math.max(1.0, Math.min(7.0, notaCalculada));
  return Math.round(notaLimitada * 10) / 10;
};

const LETRAS_FORMAS_SERVER = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

const obtenerPautaDeForma = (pautaCompleta: any, formaRaw: string): Record<string, any> => {
  if (!pautaCompleta || typeof pautaCompleta !== 'object' || Array.isArray(pautaCompleta)) {
    return {};
  }
  const forma = String(formaRaw || 'A').trim().toUpperCase();
  const keys = Object.keys(pautaCompleta);
  const esPorForma = keys.some((k) => LETRAS_FORMAS_SERVER.includes(k.toUpperCase()) && typeof pautaCompleta[k] === 'object');
  if (esPorForma) {
    return pautaCompleta[forma] || pautaCompleta[forma.toLowerCase()] || pautaCompleta['A'] || pautaCompleta['a'] || {};
  }
  return pautaCompleta;
};

const parsePreguntaConfig = (configRaw: any): {
  correcta: string | null;
  puntos: number;
  anulada: boolean;
  tipo: 'seleccion' | 'desarrollo';
} => {
  if (typeof configRaw === 'string') {
    const clean = configRaw.trim().toUpperCase();
    return { correcta: clean || null, puntos: 1, anulada: false, tipo: 'seleccion' };
  }
  if (configRaw && typeof configRaw === 'object') {
    const puntosNum = Number(configRaw.puntos);
    const puntos = Number.isFinite(puntosNum) && puntosNum > 0 ? puntosNum : 1;
    const tipo = configRaw.tipo === 'desarrollo' ? 'desarrollo' : 'seleccion';
    const anulada = Boolean(configRaw.anulada);
    const correcta = typeof configRaw.correcta === 'string' && configRaw.correcta.trim() !== ''
      ? configRaw.correcta.trim().toUpperCase()
      : null;
    return { correcta, puntos, anulada, tipo };
  }
  return { correcta: null, puntos: 1, anulada: false, tipo: 'seleccion' };
};

const evaluarResultadoFila = (fila: any, pruebaRow: any) => {
  const pautaCompleta = pruebaRow?.pauta_respuestas || {};
  const cantidadPreguntas = Number(pruebaRow?.cantidad_preguntas) || 0;
  const rawExigencia = Number(pruebaRow?.nivel_exigencia ?? 0.6);
  const nivelExigencia = rawExigencia > 1 ? rawExigencia / 100 : rawExigencia;

  const forma = String(fila?.forma || 'A').trim().toUpperCase() || 'A';
  const pauta = obtenerPautaDeForma(pautaCompleta, forma);
  const respArray = Array.isArray(fila?.respuestas_alumno)
    ? fila.respuestas_alumno
    : Array.isArray(fila?.respuestas)
    ? fila.respuestas
    : [];
  const puntajesManuales = (fila?.puntajes_manuales && typeof fila.puntajes_manuales === 'object')
    ? fila.puntajes_manuales
    : {};

  let puntajeObtenido = 0;
  let puntajeTotalPosible = 0;

  const celdas = Array.from({ length: cantidadPreguntas }, (_, idx) => {
    const numPregunta = idx + 1;
    const marcada = String(respArray[idx] || '-').trim().toUpperCase() || '-';
    const cfg = parsePreguntaConfig(pauta[String(numPregunta)] ?? pauta[numPregunta]);

    if (!cfg.anulada) {
      puntajeTotalPosible += cfg.puntos;
    }

    const rawManual = puntajesManuales[String(numPregunta)] ?? puntajesManuales[numPregunta];
    const hasManual = rawManual !== undefined && rawManual !== null && String(rawManual).trim() !== '';
    const manualParsed = hasManual ? Number(rawManual) : NaN;
    const puntajeManual = Number.isFinite(manualParsed)
      ? Math.max(0, Math.min(cfg.puntos, manualParsed))
      : null;

    let estado: 'correcta' | 'incorrecta' | 'omitida' | 'multiple' | 'anulada' | 'desarrollo';
    if (cfg.anulada) {
      estado = 'anulada';
    } else if (cfg.tipo === 'desarrollo') {
      estado = 'desarrollo';
      if (puntajeManual !== null) {
        puntajeObtenido += puntajeManual;
      }
    } else if (marcada === '*') {
      estado = 'multiple';
    } else if (marcada === '-' || marcada === '') {
      estado = 'omitida';
    } else if (cfg.correcta && marcada === cfg.correcta) {
      estado = 'correcta';
      puntajeObtenido += cfg.puntos;
    } else {
      estado = 'incorrecta';
    }

    return {
      pregunta: numPregunta,
      marcada,
      correcta: cfg.correcta,
      estado,
      puntos: cfg.puntos,
      puntaje_manual: puntajeManual,
    };
  });

  const puntajeObtenidoRedondeado = Number(puntajeObtenido.toFixed(2));
  const puntajeTotalRedondeado = Number(puntajeTotalPosible.toFixed(2));
  const tienePauta = Object.keys(pauta).length > 0;
  const notaFinal = tienePauta && puntajeTotalRedondeado > 0
    ? calcularNotaBackend(puntajeObtenidoRedondeado, puntajeTotalRedondeado, nivelExigencia)
    : 1.0;

  return {
    forma,
    puntajeObtenido: puntajeObtenidoRedondeado,
    puntajeTotalPosible: puntajeTotalRedondeado,
    notaFinal,
    celdas,
  };
};

const recalcularResultadosPrueba = async (pruebaRow: any) => {
  if (!isDbConfigured || !pruebaRow?.id) return;

  const resRows = await pool.query(
    'SELECT id, forma, respuestas_alumno, puntajes_manuales FROM resultados WHERE prueba_id = $1',
    [pruebaRow.id]
  );

  for (const row of resRows.rows) {
    const evalRow = evaluarResultadoFila(row, pruebaRow);
    await pool.query(
      'UPDATE resultados SET puntaje_obtenido = $1, nota = $2 WHERE id = $3',
      [evalRow.puntajeObtenido, evalRow.notaFinal, row.id]
    );
  }
};

const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

type UserRole = 'admin' | 'decano' | 'jefe_carrera' | 'director' | 'docente';
const VALID_ROLES: UserRole[] = ['admin', 'decano', 'jefe_carrera', 'director', 'docente'];
type ModalidadInstancia = 'superior' | 'escolar';
type EstadoSuscripcion = 'activa' | 'por_vencer' | 'vencida' | 'suspendida';

const DEFAULT_INSTANCIA_SLUG = 'uautonoma';
const DEFAULT_UA_LOGO = '/assets/aistudio/Gemini_Generated_Image_xa17yzxa17yzxa17_168ff4f6.jpeg';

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

interface AuthUser {
  id: string;
  rut?: string | null;
  nombre: string;
  email: string;
  rol: UserRole;
  es_super_admin: boolean;
  instancia_id: string | null;
  home_instancia_id: string | null;
  facultad_id: string | null;
  carrera_id: string | null;
  facultad_nombre?: string | null;
  carrera_nombre?: string | null;
  instancia?: InstanciaPublica | null;
}

interface AuthRequest extends express.Request {
  user?: AuthUser;
}

const isUuidString = (val: unknown): val is string =>
  typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());

const parseForeignId = (val: unknown): string | number | null => {
  if (val === undefined || val === null) return null;
  const str = String(val).trim();
  if (!str) return null;
  return /^\d+$/.test(str) ? Number(str) : str;
};

const isValidHexColor = (val: unknown): val is string =>
  typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());

const darkenHex = (hex: string, amount = 0.16): string => {
  const clean = hex.replace('#', '');
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - amount)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - amount)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - amount)));
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
};

const slugify = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'instancia';

const validateLogoUrl = (raw: unknown): string | null => {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (!str) return null;
  if (str.startsWith('/assets/') && !str.includes('..')) return str;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(str)) {
    if (str.length > 750_000) {
      throw new Error('El logo es demasiado pesado. Usa una imagen menor a 500 KB.');
    }
    return str;
  }
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  throw new Error('URL o imagen de logo no válida. Usa PNG, JPG, WEBP o enlace https://.');
};

const formatDateOnly = (val: any): string | null => {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
};

const computeSubscriptionStatus = (row: any): {
  estado_suscripcion: EstadoSuscripcion;
  dias_restantes: number | null;
  en_alerta: boolean;
} => {
  const activa = row.suscripcion_activa !== false;
  const alertaDias = Math.max(0, Number(row.dias_alerta_vencimiento ?? 15));
  let diasRestantes: number | null = null;

  const fechaStr = formatDateOnly(row.fecha_vencimiento);
  if (fechaStr) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const [y, m, d] = fechaStr.split('-').map(Number);
    if (y && m && d) {
      const exp = new Date(y, m - 1, d);
      exp.setHours(0, 0, 0, 0);
      diasRestantes = Math.round((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    }
  }

  if (!activa) {
    return { estado_suscripcion: 'suspendida', dias_restantes: diasRestantes, en_alerta: true };
  }
  if (diasRestantes !== null && diasRestantes < 0) {
    return { estado_suscripcion: 'vencida', dias_restantes: diasRestantes, en_alerta: true };
  }
  if (alertaDias > 0 && diasRestantes !== null && diasRestantes <= alertaDias) {
    return { estado_suscripcion: 'por_vencer', dias_restantes: diasRestantes, en_alerta: true };
  }
  return { estado_suscripcion: 'activa', dias_restantes: diasRestantes, en_alerta: false };
};

const mapInstanciaPublica = (row: any): InstanciaPublica => {
  const sub = computeSubscriptionStatus(row);
  return {
    id: String(row.id),
    slug: String(row.slug),
    nombre: String(row.nombre),
    nombre_app: String(row.nombre_app || 'EvalUA'),
    subtitulo: String(row.subtitulo || 'Evaluación y lectura automática.'),
    modalidad: row.modalidad === 'escolar' ? 'escolar' : 'superior',
    logo_url: row.logo_url || null,
    color_primario: isValidHexColor(row.color_primario) ? row.color_primario : '#DA291C',
    color_primario_hover: isValidHexColor(row.color_primario_hover)
      ? row.color_primario_hover
      : darkenHex(isValidHexColor(row.color_primario) ? row.color_primario : '#DA291C'),
    color_secundario: isValidHexColor(row.color_secundario) ? row.color_secundario : '#3D3935',
    color_fondo: isValidHexColor(row.color_fondo) ? row.color_fondo : '#F3F3F3',
    plan_nombre: String(row.plan_nombre || 'Institucional'),
    suscripcion_activa: row.suscripcion_activa !== false,
    fecha_inicio: formatDateOnly(row.fecha_inicio),
    fecha_vencimiento: formatDateOnly(row.fecha_vencimiento),
    dias_alerta_vencimiento: Math.max(0, Number(row.dias_alerta_vencimiento ?? 15)),
    es_default: Boolean(row.es_default),
    ...sub,
  };
};

let cachedDefaultInstanciaId: string | null = null;

const getDefaultInstanciaRow = async (): Promise<any | null> => {
  if (!isDbConfigured) return null;
  const res = await pool.query(
    `SELECT * FROM instancias WHERE es_default = TRUE OR slug = $1 ORDER BY es_default DESC, creado_en ASC LIMIT 1`,
    [DEFAULT_INSTANCIA_SLUG]
  );
  if (res.rows[0]?.id) cachedDefaultInstanciaId = String(res.rows[0].id);
  return res.rows[0] || null;
};

const getInstanciaRowById = async (id: string): Promise<any | null> => {
  if (!isDbConfigured || !isUuidString(id)) return null;
  const res = await pool.query(`SELECT * FROM instancias WHERE id = $1::uuid LIMIT 1`, [id]);
  return res.rows[0] || null;
};

const getInstanciaRowBySlug = async (slug: string): Promise<any | null> => {
  if (!isDbConfigured || !slug) return null;
  const res = await pool.query(`SELECT * FROM instancias WHERE LOWER(slug) = LOWER(TRIM($1)) LIMIT 1`, [slug]);
  return res.rows[0] || null;
};

const getFallbackInstancia = (): InstanciaPublica => ({
  id: 'default',
  slug: DEFAULT_INSTANCIA_SLUG,
  nombre: 'Universidad Autónoma de Chile',
  nombre_app: 'EvalUA',
  subtitulo: 'Evaluación y lectura automática.',
  modalidad: 'superior',
  logo_url: DEFAULT_UA_LOGO,
  color_primario: '#DA291C',
  color_primario_hover: '#B82116',
  color_secundario: '#3D3935',
  color_fondo: '#F3F3F3',
  plan_nombre: 'Institucional',
  suscripcion_activa: true,
  fecha_inicio: null,
  fecha_vencimiento: null,
  dias_alerta_vencimiento: 15,
  es_default: true,
  estado_suscripcion: 'activa',
  dias_restantes: null,
  en_alerta: false,
});

const getEffectiveInstanciaId = (user: AuthUser): string | null =>
  user.instancia_id || user.home_instancia_id || cachedDefaultInstanciaId;

const checkUserQuota = async (instanciaId: string | null): Promise<{ ok: boolean; used: number; max: number | null; message?: string }> => {
  if (!isDbConfigured || !instanciaId || !isUuidString(instanciaId)) return { ok: true, used: 0, max: null };
  const [instRes, countRes] = await Promise.all([
    pool.query(`SELECT max_usuarios, nombre FROM instancias WHERE id = $1::uuid LIMIT 1`, [instanciaId]),
    pool.query(`SELECT COUNT(*)::int AS total FROM usuarios WHERE instancia_id = $1::uuid`, [instanciaId]),
  ]);
  const max = instRes.rows[0]?.max_usuarios !== null && instRes.rows[0]?.max_usuarios !== undefined
    ? Number(instRes.rows[0].max_usuarios)
    : null;
  const used = Number(countRes.rows[0]?.total ?? 0);
  if (max !== null && used >= max) {
    return {
      ok: false,
      used,
      max,
      message: `Se alcanzó el límite de usuarios del plan (${used}/${max}). Contacta al administrador de plataforma para ampliar tu cupo.`,
    };
  }
  return { ok: true, used, max };
};

const getMonthlyReviewsCount = async (instanciaId: string): Promise<number> => {
  const res = await pool.query(
    `SELECT COALESCE(SUM(cantidad), 0)::int AS total
     FROM uso_revisiones
     WHERE instancia_id = $1::uuid
       AND registrado_en >= date_trunc('month', CURRENT_TIMESTAMP)`,
    [instanciaId]
  );
  return Number(res.rows[0]?.total ?? 0);
};

const checkReviewQuota = async (
  instanciaId: string | null,
  incomingCount: number
): Promise<{ ok: boolean; used: number; max: number | null; message?: string }> => {
  if (!isDbConfigured || !instanciaId || !isUuidString(instanciaId)) return { ok: true, used: 0, max: null };
  const [instRes, used] = await Promise.all([
    pool.query(`SELECT max_revisiones_mes FROM instancias WHERE id = $1::uuid LIMIT 1`, [instanciaId]),
    getMonthlyReviewsCount(instanciaId),
  ]);
  const max = instRes.rows[0]?.max_revisiones_mes !== null && instRes.rows[0]?.max_revisiones_mes !== undefined
    ? Number(instRes.rows[0].max_revisiones_mes)
    : null;
  if (max !== null && used + incomingCount > max) {
    return {
      ok: false,
      used,
      max,
      message: `Límite mensual de revisiones alcanzado (${used}/${max} este mes; intentas registrar ${incomingCount}). Contacta al administrador para ampliar tu plan.`,
    };
  }
  return { ok: true, used, max };
};

const recordReviewUsage = async (
  instanciaId: string | null,
  pruebaId: string | null,
  usuarioId: string | null,
  cantidad: number,
  origen: 'lote' | 'individual' | 'escaneo'
) => {
  if (!isDbConfigured || !instanciaId || !isUuidString(instanciaId) || cantidad <= 0) return;
  try {
    await pool.query(
      `INSERT INTO uso_revisiones (instancia_id, prueba_id, usuario_id, cantidad, origen)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5)`,
      [
        instanciaId,
        pruebaId && isUuidString(pruebaId) ? pruebaId : null,
        usuarioId && isUuidString(usuarioId) ? usuarioId : null,
        Math.round(cantidad),
        origen,
      ]
    );
  } catch (err: any) {
    console.warn('Aviso registrando consumo de revisiones:', err?.message || err);
  }
};

const cargarUsuarioPorId = async (userId: string): Promise<AuthUser | null> => {
  if (!isDbConfigured) return null;
  const res = await pool.query(
    `SELECT u.id::text AS id, u.rut, u.nombre_completo, u.email, u.rol::text AS rol,
            COALESCE(u.es_super_admin, FALSE) AS es_super_admin,
            u.instancia_id::text AS instancia_id,
            u.facultad_id::text AS facultad_id, u.carrera_id::text AS carrera_id,
            f.nombre AS facultad_nombre, c.nombre AS carrera_nombre
     FROM usuarios u
     LEFT JOIN facultades f ON f.id = u.facultad_id
     LEFT JOIN carreras c ON c.id = u.carrera_id
     WHERE u.id = $1::uuid
     LIMIT 1`,
    [userId]
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  let instRow = row.instancia_id ? await getInstanciaRowById(row.instancia_id) : null;
  if (!instRow) {
    instRow = await getDefaultInstanciaRow();
  }
  const inst = instRow ? mapInstanciaPublica(instRow) : getFallbackInstancia();
  return {
    id: row.id,
    rut: row.rut,
    nombre: row.nombre_completo,
    email: row.email,
    rol: (VALID_ROLES.includes(row.rol) ? row.rol : 'docente') as UserRole,
    es_super_admin: Boolean(row.es_super_admin),
    instancia_id: instRow ? String(instRow.id) : null,
    home_instancia_id: row.instancia_id || (instRow ? String(instRow.id) : null),
    facultad_id: row.facultad_id || null,
    carrera_id: row.carrera_id || null,
    facultad_nombre: row.facultad_nombre || null,
    carrera_nombre: row.carrera_nombre || null,
    instancia: inst,
  };
};

const authenticateToken = async (req: AuthRequest, res: express.Response, next: express.NextFunction) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({ error: 'Sesión no iniciada o token requerido.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    if (isDbConfigured && decoded?.id && isUuidString(String(decoded.id))) {
      const dbUser = await cargarUsuarioPorId(String(decoded.id));
      if (!dbUser) {
        return res.status(401).json({ error: 'Usuario no válido o eliminado.' });
      }

      // Permitir exclusivamente al Super Admin cambiar de instancia mediante cabecera X-Instance-Id
      const headerInstId = req.headers['x-instance-id'];
      if (dbUser.es_super_admin && typeof headerInstId === 'string' && isUuidString(headerInstId.trim())) {
        const targetInst = await getInstanciaRowById(headerInstId.trim());
        if (targetInst) {
          dbUser.instancia_id = String(targetInst.id);
          dbUser.instancia = mapInstanciaPublica(targetInst);
          dbUser.rol = 'admin';
        }
      }

      // Bloquear usuarios no super-admin si la suscripción de su instancia está suspendida o vencida
      if (!dbUser.es_super_admin && dbUser.instancia) {
        const st = dbUser.instancia.estado_suscripcion;
        const allowWhileInactive =
          req.path === '/api/auth/me' ||
          req.path === '/api/mi-instancia';
        if ((st === 'suspendida' || st === 'vencida') && !allowWhileInactive) {
          return res.status(403).json({
            code: 'SUBSCRIPTION_INACTIVE',
            estado_suscripcion: st,
            error:
              st === 'suspendida'
                ? 'La suscripción de esta instancia está suspendida temporalmente. Contacta al administrador.'
                : 'La suscripción de esta instancia ha vencido. Renueva tu plan para continuar operando.',
          });
        }
      }

      req.user = dbUser;
    } else {
      req.user = {
        id: String(decoded.id || ''),
        nombre: String(decoded.nombre || decoded.email || 'Usuario'),
        email: String(decoded.email || ''),
        rol: (VALID_ROLES.includes(decoded.rol) ? decoded.rol : 'docente') as UserRole,
        es_super_admin: Boolean(decoded.es_super_admin),
        instancia_id: decoded.instancia_id ? String(decoded.instancia_id) : null,
        home_instancia_id: decoded.instancia_id ? String(decoded.instancia_id) : null,
        facultad_id: decoded.facultad_id ? String(decoded.facultad_id) : null,
        carrera_id: decoded.carrera_id ? String(decoded.carrera_id) : null,
        instancia: getFallbackInstancia(),
      };
    }
    next();
  } catch {
    return res.status(401).json({ error: 'Sesión expirada o token inválido.' });
  }
};

const requireRoles = (...roles: UserRole[]) => {
  return (req: AuthRequest, res: express.Response, next: express.NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'No autenticado.' });
    }
    if (req.user.es_super_admin) {
      return next();
    }
    if (!roles.includes(req.user.rol)) {
      return res.status(403).json({ error: 'No tienes permisos para realizar esta acción.' });
    }
    next();
  };
};

const requireSuperAdmin = (req: AuthRequest, res: express.Response, next: express.NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ error: 'No autenticado.' });
  }
  if (!req.user.es_super_admin) {
    return res.status(403).json({ error: 'Acceso reservado al Administrador de Plataforma.' });
  }
  next();
};

const buildPruebaScopeSql = (user: AuthUser, alias = 'p', startIdx = 1): { sql: string; params: any[] } => {
  const instId = getEffectiveInstanciaId(user);
  const instParams: any[] = [];
  let idx = startIdx;
  let instClause = '1=1';

  if (instId && isUuidString(instId)) {
    instClause = `${alias}.instancia_id = $${idx}::uuid`;
    instParams.push(instId);
    idx++;
  }

  if (user.rol === 'admin' || user.es_super_admin) {
    return { sql: instClause, params: instParams };
  }

  if (user.rol === 'docente') {
    const p1 = `$${idx}`;
    const p2 = `$${idx + 1}`;
    return {
      sql: `${instClause} AND (
        ${alias}.docente_id = ${p1}::uuid
        OR (${alias}.docente_id IS NULL AND LOWER(TRIM(COALESCE(${alias}.nombre_docente, ''))) = LOWER(TRIM(${p2})))
        OR EXISTS (
          SELECT 1 FROM docente_asignatura da
          WHERE da.asignatura_id = ${alias}.asignatura_id
            AND (da.docente_id = ${p1}::uuid OR LOWER(TRIM(COALESCE(da.docente_nombre, ''))) = LOWER(TRIM(${p2})))
        )
        OR EXISTS (
          SELECT 1 FROM asignaturas asg_c
          JOIN cursos cu ON cu.carrera_id = asg_c.carrera_id
          WHERE asg_c.id = ${alias}.asignatura_id AND cu.docente_id = ${p1}::uuid
        )
      )`,
      params: [...instParams, user.id, user.nombre],
    };
  }

  if (user.rol === 'jefe_carrera' || user.rol === 'director') {
    if (!user.carrera_id || !isUuidString(user.carrera_id)) {
      return { sql: '1=0', params: [] };
    }
    const p1 = `$${idx}`;
    return {
      sql: `${instClause} AND (
        ${alias}.carrera_id = ${p1}::uuid
        OR EXISTS (SELECT 1 FROM asignaturas a_jc WHERE a_jc.id = ${alias}.asignatura_id AND a_jc.carrera_id = ${p1}::uuid)
        OR EXISTS (SELECT 1 FROM usuarios u_jc WHERE u_jc.id = ${alias}.docente_id AND u_jc.carrera_id = ${p1}::uuid)
        OR EXISTS (
          SELECT 1 FROM usuarios u_jc
          WHERE ${alias}.docente_id IS NULL
            AND LOWER(TRIM(COALESCE(${alias}.nombre_docente, ''))) = LOWER(TRIM(u_jc.nombre_completo))
            AND u_jc.carrera_id = ${p1}::uuid
            AND u_jc.instancia_id = ${alias}.instancia_id
        )
        OR EXISTS (
          SELECT 1 FROM asignaturas a_jc
          WHERE ${alias}.asignatura_id IS NULL
            AND LOWER(TRIM(COALESCE(${alias}.asignatura_nombre, ''))) = LOWER(TRIM(a_jc.nombre))
            AND a_jc.carrera_id = ${p1}::uuid
        )
      )`,
      params: [...instParams, user.carrera_id],
    };
  }

  if (user.rol === 'decano') {
    if (!user.facultad_id || !isUuidString(user.facultad_id)) {
      return { sql: '1=0', params: [] };
    }
    const p1 = `$${idx}`;
    return {
      sql: `${instClause} AND (
        EXISTS (
          SELECT 1 FROM carreras ca_p
          WHERE ca_p.id = ${alias}.carrera_id AND ca_p.facultad_id = ${p1}::uuid
        )
        OR EXISTS (
          SELECT 1 FROM asignaturas a_dec
          JOIN carreras ca_dec ON ca_dec.id = a_dec.carrera_id
          WHERE a_dec.id = ${alias}.asignatura_id AND ca_dec.facultad_id = ${p1}::uuid
        )
        OR EXISTS (
          SELECT 1 FROM usuarios u_dec
          LEFT JOIN carreras ca_dec ON ca_dec.id = u_dec.carrera_id
          WHERE u_dec.id = ${alias}.docente_id
            AND (u_dec.facultad_id = ${p1}::uuid OR ca_dec.facultad_id = ${p1}::uuid)
        )
        OR EXISTS (
          SELECT 1 FROM usuarios u_dec
          LEFT JOIN carreras ca_dec ON ca_dec.id = u_dec.carrera_id
          WHERE ${alias}.docente_id IS NULL
            AND LOWER(TRIM(COALESCE(${alias}.nombre_docente, ''))) = LOWER(TRIM(u_dec.nombre_completo))
            AND u_dec.instancia_id = ${alias}.instancia_id
            AND (u_dec.facultad_id = ${p1}::uuid OR ca_dec.facultad_id = ${p1}::uuid)
        )
        OR EXISTS (
          SELECT 1 FROM asignaturas a_dec
          JOIN carreras ca_dec ON ca_dec.id = a_dec.carrera_id
          WHERE ${alias}.asignatura_id IS NULL
            AND LOWER(TRIM(COALESCE(${alias}.asignatura_nombre, ''))) = LOWER(TRIM(a_dec.nombre))
            AND ca_dec.facultad_id = ${p1}::uuid
        )
      )`,
      params: [...instParams, user.facultad_id],
    };
  }

  return { sql: '1=0', params: [] };
};

const canAccessPrueba = async (user: AuthUser, pruebaId: string): Promise<boolean> => {
  if (!isDbConfigured) return true;
  if (!isUuidString(pruebaId) && !/^\d+$/.test(pruebaId)) return false;

  const scope = buildPruebaScopeSql(user, 'p', 2);
  const res = await pool.query(
    `SELECT 1 FROM pruebas p WHERE p.id = $1 AND ${scope.sql} LIMIT 1`,
    [/^\d+$/.test(pruebaId) ? Number(pruebaId) : pruebaId, ...scope.params]
  );
  return res.rows.length > 0;
};

// Inicialización segura de esquema multi-instancia y migración automática en Neon
const bootstrapDatabase = async () => {
  if (!isDbConfigured) return;
  const ddlStatements = [
    `ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'decano'`,
    `ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'jefe_carrera'`,
    `CREATE TABLE IF NOT EXISTS instancias (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      slug VARCHAR(80) UNIQUE NOT NULL,
      nombre VARCHAR(180) NOT NULL,
      nombre_app VARCHAR(100) NOT NULL DEFAULT 'EvalUA',
      subtitulo VARCHAR(180) DEFAULT 'Evaluación y lectura automática.',
      modalidad VARCHAR(30) NOT NULL DEFAULT 'superior',
      logo_url TEXT,
      color_primario VARCHAR(7) NOT NULL DEFAULT '#DA291C',
      color_primario_hover VARCHAR(7) NOT NULL DEFAULT '#B82116',
      color_secundario VARCHAR(7) NOT NULL DEFAULT '#3D3935',
      color_fondo VARCHAR(7) NOT NULL DEFAULT '#F3F3F3',
      plan_nombre VARCHAR(80) NOT NULL DEFAULT 'Institucional',
      suscripcion_activa BOOLEAN NOT NULL DEFAULT TRUE,
      fecha_inicio DATE DEFAULT CURRENT_DATE,
      fecha_vencimiento DATE,
      dias_alerta_vencimiento INT NOT NULL DEFAULT 15,
      max_usuarios INT,
      max_revisiones_mes INT,
      contacto_nombre VARCHAR(120),
      contacto_email VARCHAR(160),
      notas_admin TEXT,
      es_default BOOLEAN NOT NULL DEFAULT FALSE,
      creado_en TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      actualizado_en TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS uso_revisiones (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      instancia_id UUID NOT NULL REFERENCES instancias(id) ON DELETE CASCADE,
      prueba_id UUID,
      usuario_id UUID,
      cantidad INT NOT NULL DEFAULT 1,
      origen VARCHAR(40) NOT NULL DEFAULT 'escaneo',
      registrado_en TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_uso_revisiones_inst_fecha ON uso_revisiones (instancia_id, registrado_en)`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS es_super_admin BOOLEAN DEFAULT FALSE`,
    `ALTER TABLE sedes ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE campus ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE facultades ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE carreras ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE asignaturas ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE cursos ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE docente_asignatura ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE pruebas ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE pruebas ADD COLUMN IF NOT EXISTS nivel_exigencia NUMERIC DEFAULT 0.6`,
    `ALTER TABLE pruebas ADD COLUMN IF NOT EXISTS creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP`,
    `ALTER TABLE pruebas ADD COLUMN IF NOT EXISTS docente_id UUID`,
    `ALTER TABLE alumnos ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE resultados ADD COLUMN IF NOT EXISTS instancia_id UUID`,
    `ALTER TABLE resultados ADD COLUMN IF NOT EXISTS puntajes_manuales JSONB DEFAULT '{}'::jsonb`,
    `ALTER TABLE resultados ALTER COLUMN puntaje_obtenido TYPE NUMERIC USING puntaje_obtenido::numeric`,
    `ALTER TABLE asignaturas ALTER COLUMN carrera_id DROP NOT NULL`,
    `ALTER TABLE pruebas ADD COLUMN IF NOT EXISTS carrera_id UUID`,
  ];

  for (const sql of ddlStatements) {
    try {
      await pool.query(sql);
    } catch (err: any) {
      console.warn('Nota DDL bootstrap:', err?.message || err);
    }
  }

  // Asegurar instancia por defecto (Universidad Autónoma de Chile) y asignar registros existentes
  try {
    let defaultRow = await getDefaultInstanciaRow();
    if (!defaultRow) {
      const insertDef = await pool.query(
        `INSERT INTO instancias (
           slug, nombre, nombre_app, subtitulo, modalidad, logo_url,
           color_primario, color_primario_hover, color_secundario, color_fondo,
           plan_nombre, suscripcion_activa, dias_alerta_vencimiento, es_default
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,15,TRUE)
         ON CONFLICT (slug) DO UPDATE SET es_default = TRUE
         RETURNING *`,
        [
          DEFAULT_INSTANCIA_SLUG,
          'Universidad Autónoma de Chile',
          'EvalUA',
          'Evaluación y lectura automática.',
          'superior',
          DEFAULT_UA_LOGO,
          '#DA291C',
          '#B82116',
          '#3D3935',
          '#F3F3F3',
          'Institucional Matriz',
        ]
      );
      defaultRow = insertDef.rows[0];
    }

    const defaultId = String(defaultRow.id);
    cachedDefaultInstanciaId = defaultId;

    const tablesToBackfill = [
      'usuarios',
      'sedes',
      'campus',
      'facultades',
      'carreras',
      'asignaturas',
      'cursos',
      'docente_asignatura',
      'pruebas',
      'alumnos',
      'resultados',
    ];
    for (const tbl of tablesToBackfill) {
      await pool.query(`UPDATE ${tbl} SET instancia_id = $1::uuid WHERE instancia_id IS NULL`, [defaultId]).catch(() => {});
    }

    // Permitir RUTs de alumnos repetidos entre distintas instancias
    await pool.query(`ALTER TABLE alumnos DROP CONSTRAINT IF EXISTS alumnos_rut_key`).catch(() => {});
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_alumnos_instancia_rut ON alumnos (instancia_id, rut)`).catch(() => {});
    await pool.query(`ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rut_key`).catch(() => {});
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_usuarios_instancia_rut ON usuarios (instancia_id, rut) WHERE rut IS NOT NULL AND rut <> ''`).catch(() => {});

    // Promover admin inicial a Super Admin de la plataforma si aún no hay ninguno
    const saCount = await pool.query(`SELECT COUNT(*)::int AS total FROM usuarios WHERE es_super_admin = TRUE`);
    if ((saCount.rows[0]?.total ?? 0) === 0) {
      const promoted = await pool.query(
        `UPDATE usuarios SET es_super_admin = TRUE WHERE LOWER(email) = 'admin@uautonoma.cl' RETURNING id`
      );
      if (promoted.rows.length === 0) {
        await pool.query(
          `UPDATE usuarios SET es_super_admin = TRUE WHERE id = (SELECT id FROM usuarios WHERE rol = 'admin' ORDER BY creado_en ASC LIMIT 1)`
        );
      }
    }

    // Backfill inicial de revisiones históricas si la tabla uso_revisiones está vacía
    const usoCount = await pool.query(`SELECT COUNT(*)::int AS total FROM uso_revisiones`);
    if ((usoCount.rows[0]?.total ?? 0) === 0) {
      await pool.query(
        `INSERT INTO uso_revisiones (instancia_id, prueba_id, cantidad, origen, registrado_en)
         SELECT COALESCE(r.instancia_id, $1::uuid), r.prueba_id, 1, 'escaneo', COALESCE(r.fecha_escaneo, CURRENT_TIMESTAMP)
         FROM resultados r`,
        [defaultId]
      ).catch(() => {});
    }

    const countRes = await pool.query('SELECT COUNT(*)::int AS total FROM usuarios');
    if ((countRes.rows[0]?.total ?? 0) === 0) {
      const hash = await bcrypt.hash('Admin123!', 10);
      await pool.query(
        `INSERT INTO usuarios (rut, nombre_completo, email, password_hash, rol, instancia_id, es_super_admin)
         VALUES ($1, $2, $3, $4, 'admin', $5::uuid, TRUE)
         ON CONFLICT DO NOTHING`,
        ['00000000-0', 'Administrador General', 'admin@uautonoma.cl', hash, defaultId]
      );
      console.log('👤 Usuario administrador inicial creado: admin@uautonoma.cl');
    }
  } catch (err: any) {
    console.warn('Nota bootstrap instancias:', err?.message || err);
  }
};

const bootstrapReady = bootstrapDatabase();

// ========================================================
// RUTAS PÚBLICAS DE PERSONALIZACIÓN POR INSTANCIA
// ========================================================
app.get('/api/instancias/default', async (_req, res) => {
  await bootstrapReady;
  try {
    const row = await getDefaultInstanciaRow();
    return res.json(row ? mapInstanciaPublica(row) : getFallbackInstancia());
  } catch (error) {
    console.error('Error GET /api/instancias/default:', error);
    return res.json(getFallbackInstancia());
  }
});

app.get('/api/instancias/public/:slug', async (req, res) => {
  await bootstrapReady;
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const row = await getInstanciaRowBySlug(slug);
    if (!row) {
      return res.status(404).json({ error: 'Instancia no encontrada.' });
    }
    return res.json(mapInstanciaPublica(row));
  } catch (error: any) {
    console.error('Error GET /api/instancias/public/:slug:', error);
    return res.status(500).json({ error: 'Error cargando configuración de la instancia.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  await bootstrapReady;
  const { email, password, instancia_slug, modo_global } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: "Email y contraseña son requeridos." });
  }

  try {
    const result = await pool.query(
      `SELECT u.*, COALESCE(u.es_super_admin, FALSE) AS es_super_admin,
              f.nombre AS facultad_nombre, c.nombre AS carrera_nombre
       FROM usuarios u
       LEFT JOIN facultades f ON f.id = u.facultad_id
       LEFT JOIN carreras c ON c.id = u.carrera_id
       WHERE LOWER(u.email) = LOWER(TRIM($1))
       LIMIT 1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: "Credenciales inválidas." });
    }

    const usuario = result.rows[0];
    if (!usuario.password_hash) {
      return res.status(401).json({ error: "Esta cuenta aún no tiene contraseña configurada." });
    }

    const passwordValida = await bcrypt.compare(password, usuario.password_hash);
    if (!passwordValida) {
      return res.status(401).json({ error: "Credenciales inválidas." });
    }

    // Acceso desde la raíz global (/): reservado exclusivamente a Super Administradores
    if (modo_global && !instancia_slug) {
      if (!usuario.es_super_admin) {
        return res.status(403).json({
          error: 'Para ingresar a tu institución, utiliza el enlace directo asignado (ej: /uautonoma o /jimcentral).',
        });
      }
    }

    let instRow = usuario.instancia_id ? await getInstanciaRowById(String(usuario.instancia_id)) : await getDefaultInstanciaRow();

    // Si se ingresa desde un enlace de instancia específica (/slug), validar pertenencia estricta
    if (instancia_slug && String(instancia_slug).trim()) {
      const requestedInst = await getInstanciaRowBySlug(String(instancia_slug).trim());
      if (!requestedInst) {
        return res.status(404).json({ error: 'La instancia solicitada no existe.' });
      }
      if (!usuario.es_super_admin && String(instRow?.id || '') !== String(requestedInst.id)) {
        return res.status(403).json({ error: 'Esta cuenta no pertenece a esta institución.' });
      }
      instRow = requestedInst;
    }

    const instancia = instRow ? mapInstanciaPublica(instRow) : getFallbackInstancia();

    // Verificar estado de suscripción para usuarios no super-admin
    if (!usuario.es_super_admin && (instancia.estado_suscripcion === 'suspendida' || instancia.estado_suscripcion === 'vencida')) {
      return res.status(403).json({
        code: 'SUBSCRIPTION_INACTIVE',
        estado_suscripcion: instancia.estado_suscripcion,
        error:
          instancia.estado_suscripcion === 'suspendida'
            ? `El acceso a ${instancia.nombre} está suspendido temporalmente. Contacta al administrador.`
            : `La suscripción de ${instancia.nombre} venció el ${instancia.fecha_vencimiento}. Contacta al administrador para renovarla.`,
      });
    }

    const token = jwt.sign(
      {
        id: usuario.id,
        nombre: usuario.nombre_completo,
        email: usuario.email,
        rol: usuario.rol,
        es_super_admin: Boolean(usuario.es_super_admin),
        instancia_id: instRow ? String(instRow.id) : null,
        facultad_id: usuario.facultad_id || null,
        carrera_id: usuario.carrera_id || null,
      },
      JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.json({
      success: true,
      token,
      usuario: {
        id: usuario.id,
        rut: usuario.rut,
        nombre: usuario.nombre_completo,
        email: usuario.email,
        rol: usuario.rol,
        es_super_admin: Boolean(usuario.es_super_admin),
        instancia_id: instRow ? String(instRow.id) : null,
        home_instancia_id: usuario.instancia_id ? String(usuario.instancia_id) : (instRow ? String(instRow.id) : null),
        facultad_id: usuario.facultad_id || null,
        carrera_id: usuario.carrera_id || null,
        facultad_nombre: usuario.facultad_nombre || null,
        carrera_nombre: usuario.carrera_nombre || null,
        instancia,
      }
    });
  } catch (error) {
    console.error("Error en login:", error);
    res.status(500).json({ error: "Error interno del servidor." });
  }
});

app.get('/api/auth/me', authenticateToken, async (req: AuthRequest, res) => {
  res.json({ success: true, usuario: req.user });
});

app.get('/api/mi-instancia', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const instId = getEffectiveInstanciaId(req.user!);
    if (!isDbConfigured || !instId || !isUuidString(instId)) {
      return res.json({ instancia: getFallbackInstancia(), uso: { usuarios: 0, max_usuarios: null, revisiones_mes: 0, max_revisiones_mes: null } });
    }
    const instRow = await getInstanciaRowById(instId);
    if (!instRow) {
      return res.status(404).json({ error: 'Instancia no encontrada.' });
    }
    const [usuariosRes, revisionesMes, pruebasRes] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS total FROM usuarios WHERE instancia_id = $1::uuid`, [instId]),
      getMonthlyReviewsCount(instId),
      pool.query(`SELECT COUNT(*)::int AS total FROM pruebas WHERE instancia_id = $1::uuid`, [instId]),
    ]);
    return res.json({
      instancia: mapInstanciaPublica(instRow),
      uso: {
        usuarios: Number(usuariosRes.rows[0]?.total ?? 0),
        max_usuarios: instRow.max_usuarios !== null ? Number(instRow.max_usuarios) : null,
        revisiones_mes: revisionesMes,
        max_revisiones_mes: instRow.max_revisiones_mes !== null ? Number(instRow.max_revisiones_mes) : null,
        pruebas: Number(pruebasRes.rows[0]?.total ?? 0),
      },
    });
  } catch (error: any) {
    console.error('Error GET /api/mi-instancia:', error);
    return res.status(500).json({ error: 'Error cargando información de la instancia.' });
  }
});

// ========================================================
// CONSOLA SUPER ADMINISTRADOR: INSTANCIAS, CUOTAS Y SUSCRIPCIONES
// ========================================================
const buildInstanciasStats = async (): Promise<any[]> => {
  const [instRes, usersRes, pruebasRes, alumnosRes, revMesRes, revTotalRes] = await Promise.all([
    pool.query(`SELECT * FROM instancias ORDER BY es_default DESC, creado_en DESC`),
    pool.query(`SELECT instancia_id::text AS id, COUNT(*)::int AS total FROM usuarios GROUP BY instancia_id`),
    pool.query(`SELECT instancia_id::text AS id, COUNT(*)::int AS total FROM pruebas GROUP BY instancia_id`),
    pool.query(`SELECT instancia_id::text AS id, COUNT(*)::int AS total FROM alumnos GROUP BY instancia_id`),
    pool.query(
      `SELECT instancia_id::text AS id, COALESCE(SUM(cantidad), 0)::int AS total
       FROM uso_revisiones
       WHERE registrado_en >= date_trunc('month', CURRENT_TIMESTAMP)
       GROUP BY instancia_id`
    ),
    pool.query(
      `SELECT instancia_id::text AS id, COALESCE(SUM(cantidad), 0)::int AS total
       FROM uso_revisiones
       GROUP BY instancia_id`
    ),
  ]);

  const toMap = (rows: any[]) => new Map<string, number>(rows.map((r) => [String(r.id), Number(r.total ?? 0)]));
  const usersMap = toMap(usersRes.rows);
  const pruebasMap = toMap(pruebasRes.rows);
  const alumnosMap = toMap(alumnosRes.rows);
  const revMesMap = toMap(revMesRes.rows);
  const revTotalMap = toMap(revTotalRes.rows);

  return instRes.rows.map((row: any) => {
    const pub = mapInstanciaPublica(row);
    const id = String(row.id);
    return {
      ...pub,
      max_usuarios: row.max_usuarios !== null && row.max_usuarios !== undefined ? Number(row.max_usuarios) : null,
      max_revisiones_mes: row.max_revisiones_mes !== null && row.max_revisiones_mes !== undefined ? Number(row.max_revisiones_mes) : null,
      contacto_nombre: row.contacto_nombre || null,
      contacto_email: row.contacto_email || null,
      notas_admin: row.notas_admin || null,
      creado_en: row.creado_en,
      actualizado_en: row.actualizado_en,
      uso: {
        usuarios: usersMap.get(id) ?? 0,
        pruebas: pruebasMap.get(id) ?? 0,
        alumnos: alumnosMap.get(id) ?? 0,
        revisiones_mes: revMesMap.get(id) ?? 0,
        revisiones_total: revTotalMap.get(id) ?? 0,
      },
    };
  });
};

app.get('/api/superadmin/instancias', authenticateToken, requireSuperAdmin, async (_req, res) => {
  try {
    const lista = await buildInstanciasStats();
    return res.json(lista);
  } catch (error: any) {
    console.error('Error GET /api/superadmin/instancias:', error);
    return res.status(500).json({ error: 'Error cargando instancias.' });
  }
});

app.get('/api/superadmin/resumen', authenticateToken, requireSuperAdmin, async (_req, res) => {
  try {
    const instancias = await buildInstanciasStats();
    const serieMensualRes = await pool.query(
      `SELECT TO_CHAR(date_trunc('month', registrado_en), 'YYYY-MM') AS mes,
              COALESCE(SUM(cantidad), 0)::int AS total
       FROM uso_revisiones
       WHERE registrado_en >= date_trunc('month', CURRENT_TIMESTAMP) - INTERVAL '5 months'
       GROUP BY date_trunc('month', registrado_en)
       ORDER BY date_trunc('month', registrado_en) ASC`
    );

    const resumen = {
      total_instancias: instancias.length,
      instancias_activas: instancias.filter((i) => i.estado_suscripcion === 'activa' || i.estado_suscripcion === 'por_vencer').length,
      instancias_por_vencer: instancias.filter((i) => i.estado_suscripcion === 'por_vencer').length,
      instancias_vencidas: instancias.filter((i) => i.estado_suscripcion === 'vencida').length,
      instancias_suspendidas: instancias.filter((i) => i.estado_suscripcion === 'suspendida').length,
      instancias_superior: instancias.filter((i) => i.modalidad === 'superior').length,
      instancias_escolar: instancias.filter((i) => i.modalidad === 'escolar').length,
      total_usuarios: instancias.reduce((acc, i) => acc + i.uso.usuarios, 0),
      total_pruebas: instancias.reduce((acc, i) => acc + i.uso.pruebas, 0),
      total_revisiones_mes: instancias.reduce((acc, i) => acc + i.uso.revisiones_mes, 0),
      total_revisiones_historico: instancias.reduce((acc, i) => acc + i.uso.revisiones_total, 0),
      alertas: instancias
        .filter((i) => i.en_alerta)
        .map((i) => ({
          id: i.id,
          nombre: i.nombre,
          slug: i.slug,
          modalidad: i.modalidad,
          estado_suscripcion: i.estado_suscripcion,
          fecha_vencimiento: i.fecha_vencimiento,
          dias_restantes: i.dias_restantes,
          dias_alerta_vencimiento: i.dias_alerta_vencimiento,
        })),
      consumo_por_instancia: instancias.map((i) => ({
        nombre: i.nombre_app || i.nombre,
        institucion: i.nombre,
        revisiones_mes: i.uso.revisiones_mes,
        limite_mes: i.max_revisiones_mes,
        usuarios: i.uso.usuarios,
      })),
      serie_mensual: serieMensualRes.rows,
    };

    return res.json(resumen);
  } catch (error: any) {
    console.error('Error GET /api/superadmin/resumen:', error);
    return res.status(500).json({ error: 'Error calculando resumen global.' });
  }
});

app.post('/api/superadmin/instancias', authenticateToken, requireSuperAdmin, async (req, res) => {
  const {
    nombre,
    slug,
    nombre_app,
    subtitulo,
    modalidad,
    logo_url,
    color_primario,
    color_primario_hover,
    color_secundario,
    color_fondo,
    plan_nombre,
    suscripcion_activa,
    fecha_inicio,
    fecha_vencimiento,
    dias_alerta_vencimiento,
    max_usuarios,
    max_revisiones_mes,
    contacto_nombre,
    contacto_email,
    notas_admin,
    admin_inicial,
  } = req.body;

  if (!nombre || !String(nombre).trim()) {
    return res.status(400).json({ error: 'El nombre de la institución es obligatorio.' });
  }

  let safeLogo: string | null = null;
  try {
    safeLogo = validateLogoUrl(logo_url);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }

  const finalSlug = slugify(String(slug || nombre).trim());
  const finalModalidad: ModalidadInstancia = modalidad === 'escolar' ? 'escolar' : 'superior';
  const primary = isValidHexColor(color_primario) ? color_primario.toUpperCase() : '#1D4ED8';
  const primaryHover = isValidHexColor(color_primario_hover) ? color_primario_hover.toUpperCase() : darkenHex(primary);
  const secondary = isValidHexColor(color_secundario) ? color_secundario.toUpperCase() : '#1E293B';
  const canvas = isValidHexColor(color_fondo) ? color_fondo.toUpperCase() : '#F4F6F9';
  const maxUsersVal = max_usuarios === '' || max_usuarios === null || max_usuarios === undefined ? null : Math.max(1, Number.parseInt(String(max_usuarios), 10) || 1);
  const maxRevVal = max_revisiones_mes === '' || max_revisiones_mes === null || max_revisiones_mes === undefined ? null : Math.max(1, Number.parseInt(String(max_revisiones_mes), 10) || 1);
  const parsedAlerta = Number.parseInt(String(dias_alerta_vencimiento ?? 15), 10);
  const diasAlerta = Math.max(0, Math.min(180, Number.isNaN(parsedAlerta) ? 15 : parsedAlerta));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const dupSlug = await client.query(`SELECT 1 FROM instancias WHERE LOWER(slug) = LOWER($1) LIMIT 1`, [finalSlug]);
    if (dupSlug.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Ya existe una instancia con el identificador "${finalSlug}".` });
    }

    if (admin_inicial?.email) {
      const dupEmail = await client.query(`SELECT 1 FROM usuarios WHERE LOWER(email) = LOWER(TRIM($1)) LIMIT 1`, [admin_inicial.email]);
      if (dupEmail.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'El correo del administrador inicial ya está registrado en otra cuenta.' });
      }
      if (!admin_inicial.password || String(admin_inicial.password).length < 6) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'La contraseña del administrador inicial debe tener al menos 6 caracteres.' });
      }
    }

    const insertRes = await client.query(
      `INSERT INTO instancias (
         slug, nombre, nombre_app, subtitulo, modalidad, logo_url,
         color_primario, color_primario_hover, color_secundario, color_fondo,
         plan_nombre, suscripcion_activa, fecha_inicio, fecha_vencimiento,
         dias_alerta_vencimiento, max_usuarios, max_revisiones_mes,
         contacto_nombre, contacto_email, notas_admin, es_default
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,FALSE
       ) RETURNING *`,
      [
        finalSlug,
        String(nombre).trim(),
        String(nombre_app || nombre).trim().slice(0, 100),
        String(subtitulo || 'Evaluación y lectura automática.').trim().slice(0, 180),
        finalModalidad,
        safeLogo,
        primary,
        primaryHover,
        secondary,
        canvas,
        String(plan_nombre || (finalModalidad === 'escolar' ? 'Colegio Base' : 'Educación Superior')).trim().slice(0, 80),
        suscripcion_activa !== false,
        fecha_inicio && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha_inicio)) ? String(fecha_inicio) : new Date().toISOString().slice(0, 10),
        fecha_vencimiento && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha_vencimiento)) ? String(fecha_vencimiento) : null,
        diasAlerta,
        maxUsersVal,
        maxRevVal,
        contacto_nombre ? String(contacto_nombre).trim() : null,
        contacto_email ? String(contacto_email).trim().toLowerCase() : null,
        notas_admin ? String(notas_admin).trim() : null,
      ]
    );

    const created = insertRes.rows[0];

    if (admin_inicial?.email && admin_inicial?.password) {
      const hash = await bcrypt.hash(String(admin_inicial.password), 10);
      await client.query(
        `INSERT INTO usuarios (nombre_completo, email, password_hash, rol, instancia_id, es_super_admin)
         VALUES ($1, $2, $3, 'admin', $4::uuid, FALSE)`,
        [
          String(admin_inicial.nombre || `Administrador ${String(nombre).trim()}`).trim(),
          String(admin_inicial.email).trim().toLowerCase(),
          hash,
          created.id,
        ]
      );
    }

    await client.query('COMMIT');
    const lista = await buildInstanciasStats();
    const enriched = lista.find((i) => i.id === String(created.id)) || mapInstanciaPublica(created);
    return res.status(201).json(enriched);
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error POST /api/superadmin/instancias:', error);
    return res.status(500).json({ error: error.message || 'Error al crear instancia.' });
  } finally {
    client.release();
  }
});

app.put('/api/superadmin/instancias/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  if (!isUuidString(id)) {
    return res.status(400).json({ error: 'ID de instancia inválido.' });
  }

  const {
    nombre,
    slug,
    nombre_app,
    subtitulo,
    modalidad,
    logo_url,
    color_primario,
    color_primario_hover,
    color_secundario,
    color_fondo,
    plan_nombre,
    suscripcion_activa,
    fecha_inicio,
    fecha_vencimiento,
    dias_alerta_vencimiento,
    max_usuarios,
    max_revisiones_mes,
    contacto_nombre,
    contacto_email,
    notas_admin,
  } = req.body;

  if (!nombre || !String(nombre).trim()) {
    return res.status(400).json({ error: 'El nombre de la institución es obligatorio.' });
  }

  let safeLogo: string | null = null;
  try {
    safeLogo = validateLogoUrl(logo_url);
  } catch (err: any) {
    return res.status(400).json({ error: err.message });
  }

  const finalSlug = slugify(String(slug || nombre).trim());
  const finalModalidad: ModalidadInstancia = modalidad === 'escolar' ? 'escolar' : 'superior';
  const primary = isValidHexColor(color_primario) ? color_primario.toUpperCase() : '#DA291C';
  const primaryHover = isValidHexColor(color_primario_hover) ? color_primario_hover.toUpperCase() : darkenHex(primary);
  const secondary = isValidHexColor(color_secundario) ? color_secundario.toUpperCase() : '#3D3935';
  const canvas = isValidHexColor(color_fondo) ? color_fondo.toUpperCase() : '#F3F3F3';
  const maxUsersVal = max_usuarios === '' || max_usuarios === null || max_usuarios === undefined ? null : Math.max(1, Number.parseInt(String(max_usuarios), 10) || 1);
  const maxRevVal = max_revisiones_mes === '' || max_revisiones_mes === null || max_revisiones_mes === undefined ? null : Math.max(1, Number.parseInt(String(max_revisiones_mes), 10) || 1);
  const parsedAlertaPut = Number.parseInt(String(dias_alerta_vencimiento ?? 15), 10);
  const diasAlerta = Math.max(0, Math.min(180, Number.isNaN(parsedAlertaPut) ? 15 : parsedAlertaPut));

  try {
    const dupSlug = await pool.query(`SELECT 1 FROM instancias WHERE LOWER(slug) = LOWER($1) AND id <> $2::uuid LIMIT 1`, [finalSlug, id]);
    if (dupSlug.rows.length > 0) {
      return res.status(409).json({ error: `El identificador "${finalSlug}" ya pertenece a otra instancia.` });
    }

    const updateRes = await pool.query(
      `UPDATE instancias
       SET slug = $1,
           nombre = $2,
           nombre_app = $3,
           subtitulo = $4,
           modalidad = $5,
           logo_url = $6,
           color_primario = $7,
           color_primario_hover = $8,
           color_secundario = $9,
           color_fondo = $10,
           plan_nombre = $11,
           suscripcion_activa = $12,
           fecha_inicio = $13,
           fecha_vencimiento = $14,
           dias_alerta_vencimiento = $15,
           max_usuarios = $16,
           max_revisiones_mes = $17,
           contacto_nombre = $18,
           contacto_email = $19,
           notas_admin = $20,
           actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $21::uuid
       RETURNING *`,
      [
        finalSlug,
        String(nombre).trim(),
        String(nombre_app || nombre).trim().slice(0, 100),
        String(subtitulo || 'Evaluación y lectura automática.').trim().slice(0, 180),
        finalModalidad,
        safeLogo,
        primary,
        primaryHover,
        secondary,
        canvas,
        String(plan_nombre || 'Institucional').trim().slice(0, 80),
        suscripcion_activa !== false,
        fecha_inicio && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha_inicio)) ? String(fecha_inicio) : null,
        fecha_vencimiento && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha_vencimiento)) ? String(fecha_vencimiento) : null,
        diasAlerta,
        maxUsersVal,
        maxRevVal,
        contacto_nombre ? String(contacto_nombre).trim() : null,
        contacto_email ? String(contacto_email).trim().toLowerCase() : null,
        notas_admin ? String(notas_admin).trim() : null,
        id,
      ]
    );

    if (updateRes.rows.length === 0) {
      return res.status(404).json({ error: 'Instancia no encontrada.' });
    }
    const lista = await buildInstanciasStats();
    const enriched = lista.find((i) => i.id === id) || mapInstanciaPublica(updateRes.rows[0]);
    return res.json(enriched);
  } catch (error: any) {
    console.error('Error PUT /api/superadmin/instancias/:id:', error);
    return res.status(500).json({ error: error.message || 'Error al actualizar instancia.' });
  }
});

app.patch('/api/superadmin/instancias/:id/suscripcion', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  if (!isUuidString(id)) {
    return res.status(400).json({ error: 'ID de instancia inválido.' });
  }
  const { suscripcion_activa, extender_dias, fecha_vencimiento, dias_alerta_vencimiento } = req.body;

  try {
    const existing = await getInstanciaRowById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Instancia no encontrada.' });
    }

    let nuevaFechaVenc: string | null = formatDateOnly(existing.fecha_vencimiento);
    if (fecha_vencimiento !== undefined) {
      nuevaFechaVenc = fecha_vencimiento && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha_vencimiento)) ? String(fecha_vencimiento) : null;
    } else if (extender_dias && Number.isFinite(Number(extender_dias)) && Number(extender_dias) > 0) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      let base = today;
      if (nuevaFechaVenc) {
        const [y, m, d] = nuevaFechaVenc.split('-').map(Number);
        const expDate = new Date(y, m - 1, d);
        expDate.setHours(0, 0, 0, 0);
        if (expDate.getTime() > today.getTime()) base = expDate;
      }
      base.setDate(base.getDate() + Math.round(Number(extender_dias)));
      nuevaFechaVenc = base.toISOString().slice(0, 10);
    }

    const nuevoActiva = suscripcion_activa !== undefined ? Boolean(suscripcion_activa) : Boolean(existing.suscripcion_activa);
    const parsedAlertaPatch = dias_alerta_vencimiento !== undefined ? Number.parseInt(String(dias_alerta_vencimiento), 10) : NaN;
    const nuevoAlerta =
      dias_alerta_vencimiento !== undefined && !Number.isNaN(parsedAlertaPatch)
        ? Math.max(0, Math.min(180, parsedAlertaPatch))
        : Number(existing.dias_alerta_vencimiento ?? 15);

    await pool.query(
      `UPDATE instancias
       SET suscripcion_activa = $1,
           fecha_vencimiento = $2,
           dias_alerta_vencimiento = $3,
           actualizado_en = CURRENT_TIMESTAMP
       WHERE id = $4::uuid`,
      [nuevoActiva, nuevaFechaVenc, nuevoAlerta, id]
    );

    const lista = await buildInstanciasStats();
    const enriched = lista.find((i) => i.id === id);
    return res.json(enriched);
  } catch (error: any) {
    console.error('Error PATCH /api/superadmin/instancias/:id/suscripcion:', error);
    return res.status(500).json({ error: 'Error actualizando suscripción.' });
  }
});

app.delete('/api/superadmin/instancias/:id', authenticateToken, requireSuperAdmin, async (req, res) => {
  const { id } = req.params;
  if (!isUuidString(id)) {
    return res.status(400).json({ error: 'ID de instancia inválido.' });
  }
  try {
    const existing = await getInstanciaRowById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Instancia no encontrada.' });
    }
    if (existing.es_default) {
      return res.status(400).json({ error: 'No se puede eliminar la instancia matriz por defecto.' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM resultados WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM pruebas WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM docente_asignatura WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM alumnos WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM cursos WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM asignaturas WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM carreras WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM facultades WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM campus WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM sedes WHERE instancia_id = $1::uuid`, [id]);
      await client.query(`DELETE FROM usuarios WHERE instancia_id = $1::uuid AND COALESCE(es_super_admin, FALSE) = FALSE`, [id]);
      await client.query(`DELETE FROM instancias WHERE id = $1::uuid`, [id]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    return res.json({ success: true, id });
  } catch (error: any) {
    console.error('Error DELETE /api/superadmin/instancias/:id:', error);
    return res.status(500).json({ error: error.message || 'Error al eliminar instancia.' });
  }
});

app.post('/api/auth/change-password', authenticateToken, async (req: AuthRequest, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
  }
  try {
    const userRes = await pool.query('SELECT id, password_hash FROM usuarios WHERE id = $1::uuid', [req.user!.id]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    const valid = await bcrypt.compare(String(currentPassword || ''), userRes.rows[0].password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'La contraseña actual es incorrecta.' });
    }
    const newHash = await bcrypt.hash(String(newPassword), 10);
    await pool.query('UPDATE usuarios SET password_hash = $1 WHERE id = $2::uuid', [newHash, req.user!.id]);
    res.json({ success: true });
  } catch (error: any) {
    console.error('Error cambiando contraseña:', error);
    res.status(500).json({ error: 'No se pudo actualizar la contraseña.' });
  }
});

// ========================================================
// GESTIÓN DE USUARIOS Y ROLES (/api/usuarios)
// ========================================================
app.get('/api/usuarios', authenticateToken, async (req: AuthRequest, res) => {
  try {
    const user = req.user!;
    const instId = getEffectiveInstanciaId(user);
    const params: any[] = [];
    const conditions: string[] = [];

    if (instId && isUuidString(instId)) {
      params.push(instId);
      conditions.push(`u.instancia_id = $${params.length}::uuid`);
    }

    if (user.rol === 'decano' && !user.es_super_admin) {
      if (!user.facultad_id) return res.json([]);
      params.push(user.facultad_id);
      conditions.push(`(u.facultad_id = $${params.length}::uuid OR c.facultad_id = $${params.length}::uuid)`);
    } else if ((user.rol === 'jefe_carrera' || user.rol === 'director') && !user.es_super_admin) {
      if (!user.carrera_id) return res.json([]);
      params.push(user.carrera_id);
      conditions.push(`u.carrera_id = $${params.length}::uuid`);
    } else if (user.rol === 'docente' && !user.es_super_admin) {
      params.push(user.id);
      conditions.push(`u.id = $${params.length}::uuid`);
    }

    const whereSql = conditions.length > 0 ? conditions.join(' AND ') : '1=1';

    const result = await pool.query(
      `SELECT u.id::text AS id, u.rut, u.nombre_completo, u.email, u.rol::text AS rol,
              COALESCE(u.es_super_admin, FALSE) AS es_super_admin,
              u.instancia_id::text AS instancia_id,
              u.facultad_id::text AS facultad_id, u.carrera_id::text AS carrera_id,
              u.creado_en,
              COALESCE(f.nombre, fc.nombre) AS facultad_nombre,
              c.nombre AS carrera_nombre
       FROM usuarios u
       LEFT JOIN facultades f ON f.id = u.facultad_id
       LEFT JOIN carreras c ON c.id = u.carrera_id
       LEFT JOIN facultades fc ON fc.id = c.facultad_id
       WHERE ${whereSql}
       ORDER BY u.creado_en DESC, u.nombre_completo ASC`,
      params
    );
    res.json(result.rows);
  } catch (error: any) {
    console.error('Error GET /api/usuarios:', error);
    res.status(500).json({ error: 'Error consultando usuarios.' });
  }
});

app.post('/api/usuarios', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  const { rut, nombre_completo, email, password, rol, facultad_id, carrera_id } = req.body;

  if (!nombre_completo || !email || !password) {
    return res.status(400).json({ error: 'Nombre completo, correo y contraseña son requeridos.' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
  }
  const rolVal = VALID_ROLES.includes(rol) ? rol : 'docente';
  const instId = getEffectiveInstanciaId(req.user!);

  try {
    const quota = await checkUserQuota(instId);
    if (!quota.ok) {
      return res.status(403).json({ code: 'QUOTA_EXCEEDED', error: quota.message });
    }

    const emailTrimmed = String(email).trim().toLowerCase();
    const dup = await pool.query('SELECT 1 FROM usuarios WHERE LOWER(email) = $1 LIMIT 1', [emailTrimmed]);
    if (dup.rows.length > 0) {
      return res.status(409).json({ error: 'Ya existe un usuario registrado con ese correo.' });
    }

    let facId = facultad_id && isUuidString(String(facultad_id)) ? String(facultad_id).trim() : null;
    const carId = carrera_id && isUuidString(String(carrera_id)) ? String(carrera_id).trim() : null;

    if (carId && !facId) {
      const carRes = await pool.query('SELECT facultad_id::text AS facultad_id FROM carreras WHERE id = $1::uuid', [carId]);
      if (carRes.rows.length > 0 && carRes.rows[0].facultad_id) {
        facId = carRes.rows[0].facultad_id;
      }
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const insertRes = await pool.query(
      `INSERT INTO usuarios (rut, nombre_completo, email, password_hash, rol, facultad_id, carrera_id, instancia_id, es_super_admin)
       VALUES ($1, $2, $3, $4, $5::user_role, $6::uuid, $7::uuid, $8::uuid, FALSE)
       RETURNING id::text AS id, rut, nombre_completo, email, rol::text AS rol, facultad_id::text AS facultad_id, carrera_id::text AS carrera_id, instancia_id::text AS instancia_id, creado_en`,
      [
        rut ? String(rut).trim() : null,
        String(nombre_completo).trim(),
        emailTrimmed,
        passwordHash,
        rolVal,
        facId,
        carId,
        instId,
      ]
    );

    const created = insertRes.rows[0];
    const enriched = await cargarUsuarioPorId(created.id);
    res.status(201).json({ ...created, facultad_nombre: enriched?.facultad_nombre || null, carrera_nombre: enriched?.carrera_nombre || null });
  } catch (error: any) {
    console.error('Error POST /api/usuarios:', error);
    res.status(500).json({ error: error.message || 'Error al crear usuario.' });
  }
});

app.put('/api/usuarios/:id', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isUuidString(id)) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }

  const { rut, nombre_completo, email, password, rol, facultad_id, carrera_id } = req.body;
  if (!nombre_completo || !email) {
    return res.status(400).json({ error: 'Nombre completo y correo son requeridos.' });
  }
  const rolVal = VALID_ROLES.includes(rol) ? rol : 'docente';

  const instId = getEffectiveInstanciaId(req.user!);

  try {
    const targetRes = await pool.query('SELECT id, instancia_id::text AS instancia_id, COALESCE(es_super_admin, FALSE) AS es_super_admin FROM usuarios WHERE id = $1::uuid LIMIT 1', [id]);
    if (targetRes.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    if (!req.user!.es_super_admin && instId && String(targetRes.rows[0].instancia_id) !== String(instId)) {
      return res.status(403).json({ error: 'No tienes permiso para modificar usuarios de otra instancia.' });
    }

    const emailTrimmed = String(email).trim().toLowerCase();
    const dup = await pool.query(
      'SELECT 1 FROM usuarios WHERE LOWER(email) = $1 AND id <> $2::uuid LIMIT 1',
      [emailTrimmed, id]
    );
    if (dup.rows.length > 0) {
      return res.status(409).json({ error: 'Otro usuario ya utiliza ese correo electrónico.' });
    }

    if (req.user!.id === id && rolVal !== 'admin') {
      const adminsRes = await pool.query(`SELECT COUNT(*)::int AS total FROM usuarios WHERE rol = 'admin' AND instancia_id = $1::uuid`, [instId]);
      if ((adminsRes.rows[0]?.total ?? 0) <= 1) {
        return res.status(400).json({ error: 'No puedes quitar el rol administrador al único administrador de la instancia.' });
      }
    }

    let facId = facultad_id && isUuidString(String(facultad_id)) ? String(facultad_id).trim() : null;
    const carId = carrera_id && isUuidString(String(carrera_id)) ? String(carrera_id).trim() : null;

    if (carId && !facId) {
      const carRes = await pool.query('SELECT facultad_id::text AS facultad_id FROM carreras WHERE id = $1::uuid', [carId]);
      if (carRes.rows.length > 0 && carRes.rows[0].facultad_id) {
        facId = carRes.rows[0].facultad_id;
      }
    }

    let query: string;
    let values: any[];

    if (password && String(password).trim().length > 0) {
      if (String(password).trim().length < 6) {
        return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
      }
      const passwordHash = await bcrypt.hash(String(password).trim(), 10);
      query = `
        UPDATE usuarios
        SET rut = $1, nombre_completo = $2, email = $3, rol = $4::user_role,
            facultad_id = $5::uuid, carrera_id = $6::uuid, password_hash = $7
        WHERE id = $8::uuid
        RETURNING id::text AS id, rut, nombre_completo, email, rol::text AS rol, facultad_id::text AS facultad_id, carrera_id::text AS carrera_id, creado_en`;
      values = [
        rut ? String(rut).trim() : null,
        String(nombre_completo).trim(),
        emailTrimmed,
        rolVal,
        facId,
        carId,
        passwordHash,
        id,
      ];
    } else {
      query = `
        UPDATE usuarios
        SET rut = $1, nombre_completo = $2, email = $3, rol = $4::user_role,
            facultad_id = $5::uuid, carrera_id = $6::uuid
        WHERE id = $7::uuid
        RETURNING id::text AS id, rut, nombre_completo, email, rol::text AS rol, facultad_id::text AS facultad_id, carrera_id::text AS carrera_id, creado_en`;
      values = [
        rut ? String(rut).trim() : null,
        String(nombre_completo).trim(),
        emailTrimmed,
        rolVal,
        facId,
        carId,
        id,
      ];
    }

    const updateRes = await pool.query(query, values);
    if (updateRes.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const updated = updateRes.rows[0];
    const enriched = await cargarUsuarioPorId(updated.id);
    res.json({ ...updated, facultad_nombre: enriched?.facultad_nombre || null, carrera_nombre: enriched?.carrera_nombre || null });
  } catch (error: any) {
    console.error('Error PUT /api/usuarios/:id:', error);
    res.status(500).json({ error: error.message || 'Error al actualizar usuario.' });
  }
});

app.delete('/api/usuarios/:id', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  const { id } = req.params;
  if (!isUuidString(id)) {
    return res.status(400).json({ error: 'ID de usuario inválido.' });
  }
  if (req.user!.id === id) {
    return res.status(400).json({ error: 'No puedes eliminar tu propio usuario mientras tienes la sesión activa.' });
  }

  const instId = getEffectiveInstanciaId(req.user!);

  try {
    const targetRes = await pool.query('SELECT id, instancia_id::text AS instancia_id, COALESCE(es_super_admin, FALSE) AS es_super_admin FROM usuarios WHERE id = $1::uuid LIMIT 1', [id]);
    if (targetRes.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    if (targetRes.rows[0].es_super_admin && !req.user!.es_super_admin) {
      return res.status(403).json({ error: 'No puedes eliminar una cuenta de Super Administrador.' });
    }
    if (!req.user!.es_super_admin && instId && String(targetRes.rows[0].instancia_id) !== String(instId)) {
      return res.status(403).json({ error: 'No tienes permiso para eliminar usuarios de otra instancia.' });
    }

    await pool.query('UPDATE pruebas SET docente_id = NULL WHERE docente_id = $1::uuid', [id]).catch(() => {});
    await pool.query('UPDATE cursos SET docente_id = NULL WHERE docente_id = $1::uuid', [id]).catch(() => {});
    await pool.query('UPDATE docente_asignatura SET docente_id = NULL WHERE docente_id = $1::uuid', [id]).catch(() => {});

    const delRes = await pool.query('DELETE FROM usuarios WHERE id = $1::uuid RETURNING id::text AS id', [id]);
    if (delRes.rows.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }
    res.json({ success: true, id });
  } catch (error: any) {
    console.error('Error DELETE /api/usuarios/:id:', error);
    res.status(500).json({ error: error.message || 'Error al eliminar usuario.' });
  }
});

app.post('/api/pruebas', authenticateToken, async (req: AuthRequest, res) => {
  const {
    nombre_docente,
    docente_id,
    asignatura,
    asignatura_id,
    carrera_id,
    nombre_prueba,
    cantidad_preguntas,
    cantidad_alternativas,
    cantidad_formas,
    pauta_respuestas
  } = req.body;

  const currentUser = req.user!;
  const instId = getEffectiveInstanciaId(currentUser);
  const parsedPreguntas = Number.parseInt(String(cantidad_preguntas ?? ''), 10);
  const numPreguntas = Number.isFinite(parsedPreguntas) && parsedPreguntas > 0 ? Math.min(255, parsedPreguntas) : 30;
  const parsedAlternativas = Number.parseInt(String(cantidad_alternativas ?? ''), 10);
  const numAlternativas = parsedAlternativas === 4 || parsedAlternativas === 5 ? parsedAlternativas : 4;
  const parsedFormas = Number.parseInt(String(cantidad_formas ?? ''), 10);
  const numFormas = Number.isFinite(parsedFormas) && parsedFormas >= 1 && parsedFormas <= 4 ? parsedFormas : 1;

  let targetDocenteId: string | null = currentUser.id;
  let targetDocenteNombre = currentUser.nombre;

  if ((currentUser.rol === 'admin' || currentUser.es_super_admin) && docente_id && isUuidString(String(docente_id))) {
    const docUser = await cargarUsuarioPorId(String(docente_id));
    if (docUser) {
      targetDocenteId = docUser.id;
      targetDocenteNombre = docUser.nombre;
    }
  } else if ((currentUser.rol === 'admin' || currentUser.es_super_admin) && nombre_docente) {
    targetDocenteNombre = String(nombre_docente).trim();
  }

  let resolvedAsigId: string | null = asignatura_id && isUuidString(String(asignatura_id)) ? String(asignatura_id).trim() : null;
  let resolvedAsigNombre = asignatura ? String(asignatura).trim() : '';
  let resolvedCarreraId: string | null = carrera_id && isUuidString(String(carrera_id)) ? String(carrera_id).trim() : null;
  let resolvedCarreraNombre: string | null = null;

  if (isDbConfigured) {
    try {
      if (resolvedAsigId) {
        const asigRow = await pool.query('SELECT id::text AS id, nombre FROM asignaturas WHERE id = $1::uuid AND instancia_id = $2::uuid LIMIT 1', [resolvedAsigId, instId]);
        if (asigRow.rows.length > 0) {
          resolvedAsigNombre = asigRow.rows[0].nombre;
        } else {
          resolvedAsigId = null;
        }
      } else if (resolvedAsigNombre) {
        const asigByName = await pool.query(
          'SELECT id::text AS id, nombre FROM asignaturas WHERE LOWER(TRIM(nombre)) = LOWER(TRIM($1)) AND instancia_id = $2::uuid LIMIT 1',
          [resolvedAsigNombre, instId]
        );
        if (asigByName.rows.length > 0) {
          resolvedAsigId = asigByName.rows[0].id;
          resolvedAsigNombre = asigByName.rows[0].nombre;
        }
      }
      if (resolvedCarreraId) {
        const carRow = await pool.query(
          'SELECT id::text AS id, nombre FROM carreras WHERE id = $1::uuid AND instancia_id = $2::uuid LIMIT 1',
          [resolvedCarreraId, instId]
        );
        if (carRow.rows.length > 0) {
          resolvedCarreraNombre = carRow.rows[0].nombre;
        } else {
          resolvedCarreraId = null;
        }
      }
    } catch {}
  }

  if (!resolvedAsigNombre) resolvedAsigNombre = 'General';

  const mockId = `PRU-${Date.now()}`;
  memoriaPruebas[mockId] = {
    id: mockId,
    instancia_id: instId,
    docente_id: targetDocenteId,
    nombre_docente: targetDocenteNombre,
    asignatura_id: resolvedAsigId,
    asignatura_nombre: resolvedAsigNombre,
    carrera_id: resolvedCarreraId,
    carrera_nombre: resolvedCarreraNombre,
    nombre: nombre_prueba,
    cantidad_preguntas: numPreguntas,
    cantidad_alternativas: numAlternativas,
    cantidad_formas: numFormas,
    pauta_respuestas: pauta_respuestas || {},
    nivel_exigencia: 0.6,
    creado_en: new Date().toISOString(),
  };
  guardarMemoria(memoriaPruebas);

  if (isDbConfigured) {
    try {
      const query = `
        INSERT INTO pruebas (
          instancia_id, docente_id, nombre_docente, asignatura_id, asignatura_nombre, carrera_id, nombre,
          cantidad_preguntas, cantidad_alternativas, cantidad_formas, pauta_respuestas
        ) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6::uuid, $7, $8, $9, $10, $11) RETURNING *;
      `;

      const values = [
        instId,
        isUuidString(targetDocenteId) ? targetDocenteId : null,
        targetDocenteNombre,
        resolvedAsigId,
        resolvedAsigNombre,
        resolvedCarreraId,
        nombre_prueba,
        numPreguntas,
        numAlternativas,
        numFormas,
        JSON.stringify(pauta_respuestas || {})
      ];

      const result = await safeQuery(query, values);
      if (result.rows.length > 0) {
        const realRow = { ...result.rows[0], carrera_nombre: resolvedCarreraNombre };
        const realId = String(realRow.id);
        delete memoriaPruebas[mockId];
        memoriaPruebas[realId] = realRow;
        guardarMemoria(memoriaPruebas);
        return res.status(201).json({ success: true, id: realId, prueba: realRow });
      }
    } catch (error) {
      console.warn("DB no disponible en inserción, usando memoria:", error);
    }
  }

  res.status(201).json({ success: true, id: mockId, prueba: memoriaPruebas[mockId] });
});

// 1. GET /api/pruebas: Retorna las pruebas visibles según rol del usuario autenticado
app.get('/api/pruebas', authenticateToken, async (req: AuthRequest, res) => {
  await bootstrapReady;
  const user = req.user!;

  if (isDbConfigured) {
    try {
      const dbPool = pool?.isRealPool ? pool.getRealPool() : pool;
      const scope = buildPruebaScopeSql(user, 'p', 1);
      const result = await dbPool.query(
        `SELECT p.*,
                COALESCE(u_doc.nombre_completo, p.nombre_docente) AS docente_nombre_display,
                ca.id::text AS carrera_id,
                ca.nombre AS carrera_nombre,
                f.id::text AS facultad_id,
                f.nombre AS facultad_nombre
         FROM pruebas p
         LEFT JOIN asignaturas asg ON asg.id = p.asignatura_id
         LEFT JOIN usuarios u_doc ON u_doc.id = p.docente_id
         LEFT JOIN carreras ca ON ca.id = COALESCE(p.carrera_id, asg.carrera_id, u_doc.carrera_id)
         LEFT JOIN facultades f ON f.id = COALESCE(ca.facultad_id, u_doc.facultad_id)
         WHERE ${scope.sql}
         ORDER BY p.creado_en DESC`,
        scope.params
      );
      return res.json(result.rows);
    } catch (error) {
      console.warn("Error consultando pruebas en base de datos:", error);
    }
  }

  const listaEnMemoria = Object.values(memoriaPruebas);
  res.json(listaEnMemoria);
});

app.get('/api/pruebas/:id', authenticateToken, async (req: AuthRequest, res) => {
  const { id } = req.params;
  const user = req.user!;

  if (isDbConfigured) {
    try {
      const isUuid = isUuidString(id);
      const isNum = /^\d+$/.test(id);
      if (isUuid || isNum) {
        const allowed = await canAccessPrueba(user, id);
        if (!allowed) {
          return res.status(403).json({ error: 'No tienes acceso a esta evaluación.' });
        }
        const dbPool = pool?.isRealPool ? pool.getRealPool() : pool;
        const result = await dbPool.query('SELECT * FROM pruebas WHERE id = $1', [isNum ? Number(id) : id]);
        if (result.rows.length > 0) {
          memoriaPruebas[id] = result.rows[0];
          return res.json({ success: true, prueba: result.rows[0] });
        }
      }
    } catch (error) {
      console.warn("Consulta DB /api/pruebas/:id:", error);
    }
  }

  if (memoriaPruebas[id]) {
    return res.json({ success: true, prueba: memoriaPruebas[id] });
  }

  res.status(404).json({ error: 'Prueba no encontrada.' });
});

// 2. PUT /api/pruebas/:id
app.put('/api/pruebas/:id', authenticateToken, async (req: AuthRequest, res) => {
  const { id } = req.params;
  const user = req.user!;
  const {
    nombre, cantidad_preguntas, cantidad_alternativas, cantidad_formas,
    nivel_exigencia, pauta_respuestas, hojas_impresas, carrera_id
  } = req.body;

  try {
    const allowed = await canAccessPrueba(user, id);
    if (!allowed) {
      return res.status(403).json({ error: 'No tienes permiso para modificar esta evaluación.' });
    }

    const current = await pool.query('SELECT hojas_impresas, cantidad_preguntas, cantidad_alternativas, instancia_id FROM pruebas WHERE id = $1', [id]);
    if (current.rows.length === 0) return res.status(404).json({ error: "Prueba no encontrada" });

    const pruebaActual = current.rows[0];

    if (pruebaActual.hojas_impresas) {
      if (
        (cantidad_preguntas !== undefined && cantidad_preguntas !== pruebaActual.cantidad_preguntas) ||
        (cantidad_alternativas !== undefined && cantidad_alternativas !== pruebaActual.cantidad_alternativas)
      ) {
        return res.status(403).json({
          error: "La prueba ya fue impresa. No puedes cambiar la cantidad de preguntas o alternativas. Crea una nueva prueba si necesitas cambios."
        });
      }
    }

    const parsedPreguntas = cantidad_preguntas !== undefined ? Number.parseInt(String(cantidad_preguntas), 10) : undefined;
    const parsedAlternativas = cantidad_alternativas !== undefined ? Number.parseInt(String(cantidad_alternativas), 10) : undefined;
    const parsedFormas = cantidad_formas !== undefined ? Number.parseInt(String(cantidad_formas), 10) : undefined;
    const shouldUpdateCarrera = carrera_id !== undefined;
    let resolvedCarreraId: string | null = null;
    let resolvedCarreraNombre: string | null = null;
    if (shouldUpdateCarrera && carrera_id && isUuidString(String(carrera_id))) {
      const carRow = await pool.query(
        'SELECT id::text AS id, nombre FROM carreras WHERE id = $1::uuid AND instancia_id = $2::uuid LIMIT 1',
        [String(carrera_id).trim(), pruebaActual.instancia_id || getEffectiveInstanciaId(user)]
      );
      if (carRow.rows.length > 0) {
        resolvedCarreraId = carRow.rows[0].id;
        resolvedCarreraNombre = carRow.rows[0].nombre;
      }
    }

    const query = `
      UPDATE pruebas
      SET nombre = COALESCE($1, nombre),
          cantidad_preguntas = COALESCE($2, cantidad_preguntas),
          cantidad_alternativas = COALESCE($3, cantidad_alternativas),
          cantidad_formas = COALESCE($4, cantidad_formas),
          nivel_exigencia = COALESCE($5, nivel_exigencia),
          pauta_respuestas = COALESCE($6, pauta_respuestas),
          hojas_impresas = COALESCE($7, hojas_impresas),
          carrera_id = CASE WHEN $8::boolean THEN $9::uuid ELSE carrera_id END
      WHERE id = $10 RETURNING *;
    `;

    const values = [
      nombre,
      parsedPreguntas !== undefined && Number.isFinite(parsedPreguntas) ? parsedPreguntas : null,
      parsedAlternativas !== undefined && Number.isFinite(parsedAlternativas) ? parsedAlternativas : null,
      parsedFormas !== undefined && Number.isFinite(parsedFormas) ? parsedFormas : null,
      nivel_exigencia,
      pauta_respuestas,
      hojas_impresas,
      shouldUpdateCarrera,
      resolvedCarreraId,
      id
    ];
    const result = await pool.query(query, values);
    if (result.rows.length > 0) {
      const updatedOut = shouldUpdateCarrera
        ? { ...result.rows[0], carrera_nombre: resolvedCarreraNombre }
        : result.rows[0];
      memoriaPruebas[id] = updatedOut;
      guardarMemoria(memoriaPruebas);
      if (pauta_respuestas !== undefined || nivel_exigencia !== undefined) {
        await recalcularResultadosPrueba(result.rows[0]);
      }
      return res.status(200).json(updatedOut);
    }
    res.status(200).json(result.rows[0]);
  } catch (error) {
    console.error("Error actualizando prueba:", error);
    res.status(500).json({ error: "Error interno del servidor" });
  }
});

// 3. DELETE /api/pruebas/:id
app.delete('/api/pruebas/:id', authenticateToken, async (req: AuthRequest, res) => {
  const { id } = req.params;
  const user = req.user!;

  if (isDbConfigured) {
    const isUuid = isUuidString(id);
    const isNum = /^\d+$/.test(id);
    if (isUuid || isNum) {
      const allowed = await canAccessPrueba(user, id);
      if (!allowed) {
        return res.status(403).json({ error: 'No tienes permiso para eliminar esta evaluación.' });
      }

      const dbPool = pool?.isRealPool ? pool.getRealPool() : pool;
      const client = await dbPool.connect();
      try {
        const targetId = isNum ? Number(id) : id;
        await client.query('BEGIN');
        await client.query('DELETE FROM resultados WHERE prueba_id = $1', [targetId]);
        const result = await client.query(
          'DELETE FROM pruebas WHERE id = $1 RETURNING *',
          [targetId]
        );
        await client.query('COMMIT');
        if (result.rows.length === 0) {
          return res.status(404).json({ error: 'Prueba no encontrada' });
        }
        if (memoriaPruebas[id]) {
          delete memoriaPruebas[id];
          guardarMemoria(memoriaPruebas);
        }
        return res.json({ success: true, deleted: result.rows[0] });
      } catch (error: any) {
        await client.query('ROLLBACK').catch(() => {});
        console.error("Error DELETE /api/pruebas/:id:", error);
        return res.status(500).json({ error: error.message || 'Error al eliminar prueba' });
      } finally {
        client.release();
      }
    }
  }

  if (memoriaPruebas[id]) {
    delete memoriaPruebas[id];
    guardarMemoria(memoriaPruebas);
  }
  return res.json({ success: true, id });
});

// ========================================================
// ENTIDADES ACADÉMICAS (sedes, campus, facultades, carreras, asignaturas)
// ========================================================

const ACADEMIC_BACKUP_FILE = path.join(process.cwd(), '.academic_db.json');

interface AcademicData {
  sedes: any[];
  campus: any[];
  facultades: any[];
  carreras: any[];
  asignaturas: any[];
  docente_asignatura: any[];
}

const DEFAULT_ACADEMIC_DATA: AcademicData = {
  sedes: [
    { id: 1, nombre: 'Sede Santiago' },
    { id: 2, nombre: 'Sede Temuco' },
    { id: 3, nombre: 'Sede Talca' },
  ],
  campus: [
    { id: 1, nombre: 'Campus Providencia', sede_id: 1 },
    { id: 2, nombre: 'Campus El Llano Subercaseaux', sede_id: 1 },
    { id: 3, nombre: 'Campus Alemania', sede_id: 2 },
  ],
  facultades: [
    { id: 1, nombre: 'Facultad de Ingeniería', campus_id: 1 },
    { id: 2, nombre: 'Facultad de Ciencias de la Salud', campus_id: 2 },
    { id: 3, nombre: 'Facultad de Administración y Negocios', campus_id: 1 },
  ],
  carreras: [
    { id: 1, nombre: 'Ingeniería Civil en Informática', facultad_id: 1 },
    { id: 2, nombre: 'Ingeniería Civil Industrial', facultad_id: 1 },
    { id: 3, nombre: 'Medicina', facultad_id: 2 },
  ],
  asignaturas: [
    { id: 1, nombre: 'Cálculo Multivariable', carrera_id: 1 },
    { id: 2, nombre: 'Estructuras de Datos y Algoritmos', carrera_id: 1 },
    { id: 3, nombre: 'Física Clásica', carrera_id: 1 },
  ],
  docente_asignatura: [
    { id: 1, docente_nombre: 'Prof. Andrés Valenzuela', asignatura_id: 1, seccion: 'Sección 1' },
    { id: 2, docente_nombre: 'Prof. Andrés Valenzuela', asignatura_id: 2, seccion: 'Sección 2' },
    { id: 3, docente_nombre: 'Prof. Carlos Soto', asignatura_id: 3, seccion: 'Sección 1' },
  ],
};

const cargarAcademicMemoria = (): AcademicData => {
  try {
    if (fs.existsSync(ACADEMIC_BACKUP_FILE)) {
      const contenido = fs.readFileSync(ACADEMIC_BACKUP_FILE, 'utf-8');
      const parsed = JSON.parse(contenido);
      return {
        sedes: parsed.sedes || DEFAULT_ACADEMIC_DATA.sedes,
        campus: parsed.campus || DEFAULT_ACADEMIC_DATA.campus,
        facultades: parsed.facultades || DEFAULT_ACADEMIC_DATA.facultades,
        carreras: parsed.carreras || DEFAULT_ACADEMIC_DATA.carreras,
        asignaturas: parsed.asignaturas || DEFAULT_ACADEMIC_DATA.asignaturas,
        docente_asignatura: parsed.docente_asignatura || DEFAULT_ACADEMIC_DATA.docente_asignatura,
      };
    }
  } catch (e) {
    console.warn('Nota: Creando almacenamiento local para entidades académicas');
  }
  return { ...DEFAULT_ACADEMIC_DATA };
};

const guardarAcademicMemoria = (data: AcademicData) => {
  try {
    fs.writeFileSync(ACADEMIC_BACKUP_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Error guardando respaldo académico:', e);
  }
};

const memoriaAcademica: AcademicData = cargarAcademicMemoria();

// Pool activo de PostgreSQL (Neon) sólo si DATABASE_URL está configurada
const activePool = isDbConfigured ? (pool?.isRealPool ? pool.getRealPool() : pool) : null;

// 1. RUTAS PARA SEDES
app.get('/api/sedes', authenticateToken, async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    if (activePool) {
      const { rows } = await activePool.query(
        `SELECT id, nombre, COALESCE(ciudad, '') as ciudad FROM sedes WHERE instancia_id = $1::uuid ORDER BY id ASC`,
        [instId]
      );
      return res.status(200).json(rows);
    }
    const actual = cargarAcademicMemoria();
    return res.status(200).json(actual.sedes);
  } catch (error: any) {
    console.error('Error GET /api/sedes:', error);
    return res.status(200).json(cargarAcademicMemoria().sedes);
  }
});

app.post('/api/sedes', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  const { nombre, ciudad } = req.body;
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    const result = await pool.query(
      'INSERT INTO sedes (nombre, ciudad, instancia_id) VALUES ($1, $2, $3::uuid) RETURNING *',
      [nombre, ciudad, instId]
    );
    res.status(201).json(result.rows[0]);
  } catch (error: any) {
    console.error('Error POST /api/sedes:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// 2. RUTAS PARA CAMPUS
app.get('/api/campus', authenticateToken, async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    if (activePool) {
      const { rows } = await activePool.query(
        `SELECT c.*, s.nombre AS sede_nombre
         FROM campus c
         LEFT JOIN sedes s ON c.sede_id = s.id
         WHERE c.instancia_id = $1::uuid
         ORDER BY c.id ASC`,
        [instId]
      );
      return res.status(200).json(rows);
    }
    const actual = cargarAcademicMemoria();
    const sedeMap = new Map(actual.sedes.map((s: any) => [String(s.id), s.nombre]));
    const enMemoria = actual.campus.map((c: any) => ({
      ...c,
      sede_nombre: sedeMap.get(String(c.sede_id)) || 'Sin sede'
    }));
    return res.status(200).json(enMemoria);
  } catch (error: any) {
    console.error('Error GET /api/campus:', error);
    const actual = cargarAcademicMemoria();
    const sedeMap = new Map(actual.sedes.map((s: any) => [String(s.id), s.nombre]));
    return res.status(200).json(actual.campus.map((c: any) => ({
      ...c,
      sede_nombre: sedeMap.get(String(c.sede_id)) || 'Sin sede'
    })));
  }
});

app.post('/api/campus', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  try {
    const { nombre, sede_id, direccion } = req.body;
    const instId = getEffectiveInstanciaId(req.user!);
    if (!nombre) {
      return res.status(400).json({ error: 'El campo nombre es requerido' });
    }

    const parsedSedeId = parseForeignId(sede_id);

    if (activePool) {
      const { rows } = await activePool.query(
        'INSERT INTO campus (nombre, sede_id, direccion, instancia_id) VALUES ($1, $2, $3, $4::uuid) RETURNING *',
        [String(nombre).trim(), parsedSedeId, direccion ? String(direccion).trim() : null, instId]
      );
      return res.status(201).json(rows[0]);
    }

    const data = cargarAcademicMemoria();
    const newId = data.campus.length > 0
      ? Math.max(...data.campus.map((c: any) => Number(c.id) || 0)) + 1
      : 1;
    const item = { id: newId, nombre: String(nombre).trim(), sede_id: parsedSedeId, direccion: direccion ? String(direccion).trim() : '' };
    data.campus.push(item);
    guardarAcademicMemoria(data);
    return res.status(201).json(item);
  } catch (error: any) {
    console.error('Error POST /api/campus:', error);
    return res.status(500).json({ error: error.message || 'Error al crear campus' });
  }
});

// 3. RUTAS PARA FACULTADES / NIVELES
app.get('/api/facultades', authenticateToken, async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    if (activePool) {
      const { rows } = await activePool.query(
        `SELECT f.*, c.nombre AS campus_nombre
         FROM facultades f
         LEFT JOIN campus c ON f.campus_id = c.id
         WHERE f.instancia_id = $1::uuid
         ORDER BY f.id ASC`,
        [instId]
      );
      return res.status(200).json(rows);
    }
    const actual = cargarAcademicMemoria();
    const campusMap = new Map(actual.campus.map((c: any) => [String(c.id), c.nombre]));
    const enMemoria = actual.facultades.map((f: any) => ({
      ...f,
      campus_nombre: campusMap.get(String(f.campus_id)) || 'Sin campus'
    }));
    return res.status(200).json(enMemoria);
  } catch (error: any) {
    console.error('Error GET /api/facultades:', error);
    const actual = cargarAcademicMemoria();
    const campusMap = new Map(actual.campus.map((c: any) => [String(c.id), c.nombre]));
    return res.status(200).json(actual.facultades.map((f: any) => ({
      ...f,
      campus_nombre: campusMap.get(String(f.campus_id)) || 'Sin campus'
    })));
  }
});

app.post('/api/facultades', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  try {
    const { nombre, campus_id } = req.body;
    const instId = getEffectiveInstanciaId(req.user!);
    if (!nombre) {
      return res.status(400).json({ error: 'El campo nombre es requerido' });
    }

    const parsedCampusId = parseForeignId(campus_id);

    if (activePool) {
      const { rows } = await activePool.query(
        'INSERT INTO facultades (nombre, campus_id, instancia_id) VALUES ($1, $2, $3::uuid) RETURNING *',
        [String(nombre).trim(), parsedCampusId, instId]
      );
      return res.status(201).json(rows[0]);
    }

    const data = cargarAcademicMemoria();
    const newId = data.facultades.length > 0
      ? Math.max(...data.facultades.map((f: any) => Number(f.id) || 0)) + 1
      : 1;
    const item = { id: newId, nombre: String(nombre).trim(), campus_id: parsedCampusId };
    data.facultades.push(item);
    guardarAcademicMemoria(data);
    return res.status(201).json(item);
  } catch (error: any) {
    console.error('Error POST /api/facultades:', error);
    return res.status(500).json({ error: error.message || 'Error al crear facultad' });
  }
});

// 4. RUTAS PARA CARRERAS / CURSOS
app.get('/api/carreras', authenticateToken, async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    if (activePool) {
      const { rows } = await activePool.query(
        `SELECT ca.*, f.nombre AS facultad_nombre
         FROM carreras ca
         LEFT JOIN facultades f ON ca.facultad_id = f.id
         WHERE ca.instancia_id = $1::uuid
         ORDER BY ca.id ASC`,
        [instId]
      );
      return res.status(200).json(rows);
    }
    const actual = cargarAcademicMemoria();
    const facultadMap = new Map(actual.facultades.map((f: any) => [String(f.id), f.nombre]));
    const enMemoria = actual.carreras.map((c: any) => ({
      ...c,
      facultad_nombre: facultadMap.get(String(c.facultad_id)) || 'Sin facultad'
    }));
    return res.status(200).json(enMemoria);
  } catch (error: any) {
    console.error('Error GET /api/carreras:', error);
    const actual = cargarAcademicMemoria();
    const facultadMap = new Map(actual.facultades.map((f: any) => [String(f.id), f.nombre]));
    return res.status(200).json(actual.carreras.map((c: any) => ({
      ...c,
      facultad_nombre: facultadMap.get(String(c.facultad_id)) || 'Sin facultad'
    })));
  }
});

app.post('/api/carreras', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  try {
    const { nombre, facultad_id, codigo } = req.body;
    const instId = getEffectiveInstanciaId(req.user!);
    if (!nombre) {
      return res.status(400).json({ error: 'El campo nombre es requerido' });
    }

    const parsedFacultadId = parseForeignId(facultad_id);

    if (activePool) {
      const { rows } = await activePool.query(
        'INSERT INTO carreras (nombre, facultad_id, codigo, instancia_id) VALUES ($1, $2, $3, $4::uuid) RETURNING *',
        [String(nombre).trim(), parsedFacultadId, codigo ? String(codigo).trim() : null, instId]
      );
      return res.status(201).json(rows[0]);
    }

    const data = cargarAcademicMemoria();
    const newId = data.carreras.length > 0
      ? Math.max(...data.carreras.map((c: any) => Number(c.id) || 0)) + 1
      : 1;
    const item = { id: newId, nombre: String(nombre).trim(), facultad_id: parsedFacultadId, codigo: codigo ? String(codigo).trim() : '' };
    data.carreras.push(item);
    guardarAcademicMemoria(data);
    return res.status(201).json(item);
  } catch (error: any) {
    console.error('Error POST /api/carreras:', error);
    return res.status(500).json({ error: error.message || 'Error al crear carrera' });
  }
});

// Creación masiva de cursos (ideal para colegios: rangos 1° a 8° Básico A/B/C, etc.)
app.post('/api/carreras/bulk', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  try {
    const instId = getEffectiveInstanciaId(req.user!);
    const cursosInput = Array.isArray(req.body?.cursos) ? req.body.cursos : [];
    if (cursosInput.length === 0) {
      return res.status(400).json({ error: 'Debes indicar al menos un curso para crear.' });
    }
    if (cursosInput.length > 200) {
      return res.status(400).json({ error: 'Máximo 200 cursos por lote.' });
    }

    const normalizados: Array<{ nombre: string; codigo: string | null; facultad_id: string | number | null }> = [];
    const seenInPayload = new Set<string>();
    for (const raw of cursosInput) {
      const nombre = String(raw?.nombre || '').trim();
      if (!nombre) continue;
      const key = nombre.toLowerCase();
      if (seenInPayload.has(key)) continue;
      seenInPayload.add(key);
      normalizados.push({
        nombre,
        codigo: raw?.codigo ? String(raw.codigo).trim().toUpperCase() : null,
        facultad_id: parseForeignId(raw?.facultad_id),
      });
    }

    if (normalizados.length === 0) {
      return res.status(400).json({ error: 'Ningún curso válido para crear.' });
    }

    if (activePool) {
      const [existRes, facRes] = await Promise.all([
        activePool.query('SELECT LOWER(TRIM(nombre)) AS key FROM carreras WHERE instancia_id = $1::uuid', [instId]),
        activePool.query('SELECT id::text AS id, nombre FROM facultades WHERE instancia_id = $1::uuid', [instId]),
      ]);
      const existentes = new Set<string>(existRes.rows.map((r: any) => String(r.key)));
      const validFacMap = new Map<string, string>(facRes.rows.map((f: any) => [String(f.id), String(f.nombre)]));

      const creados: any[] = [];
      let omitidos = 0;

      for (const c of normalizados) {
        if (existentes.has(c.nombre.toLowerCase())) {
          omitidos++;
          continue;
        }
        const facIdVal = c.facultad_id && validFacMap.has(String(c.facultad_id)) ? c.facultad_id : null;
        const { rows } = await activePool.query(
          'INSERT INTO carreras (nombre, facultad_id, codigo, instancia_id) VALUES ($1, $2, $3, $4::uuid) RETURNING *',
          [c.nombre, facIdVal, c.codigo, instId]
        );
        if (rows[0]) {
          creados.push({
            ...rows[0],
            facultad_nombre: facIdVal ? validFacMap.get(String(facIdVal)) || null : null,
          });
          existentes.add(c.nombre.toLowerCase());
        }
      }

      return res.status(201).json({ creados: creados.length, omitidos, cursos: creados });
    }

    const data = cargarAcademicMemoria();
    const existentes = new Set<string>(data.carreras.map((c: any) => String(c.nombre || '').trim().toLowerCase()));
    const facMap = new Map<string, string>(data.facultades.map((f: any) => [String(f.id), String(f.nombre)]));
    let nextId = data.carreras.length > 0 ? Math.max(...data.carreras.map((c: any) => Number(c.id) || 0)) + 1 : 1;
    const creados: any[] = [];
    let omitidos = 0;
    for (const c of normalizados) {
      if (existentes.has(c.nombre.toLowerCase())) {
        omitidos++;
        continue;
      }
      const item = {
        id: nextId++,
        nombre: c.nombre,
        facultad_id: c.facultad_id,
        codigo: c.codigo || '',
      };
      data.carreras.push(item);
      existentes.add(c.nombre.toLowerCase());
      creados.push({ ...item, facultad_nombre: c.facultad_id ? facMap.get(String(c.facultad_id)) || null : null });
    }
    guardarAcademicMemoria(data);
    return res.status(201).json({ creados: creados.length, omitidos, cursos: creados });
  } catch (error: any) {
    console.error('Error POST /api/carreras/bulk:', error);
    return res.status(500).json({ error: error.message || 'Error al generar cursos en lote' });
  }
});

// 5. RUTAS PARA ASIGNATURAS
app.get('/api/asignaturas', authenticateToken, async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    if (activePool) {
      const { rows } = await activePool.query(
        `SELECT a.*, ca.nombre AS carrera_nombre, ca.facultad_id AS facultad_id
         FROM asignaturas a
         LEFT JOIN carreras ca ON a.carrera_id = ca.id
         WHERE a.instancia_id = $1::uuid
         ORDER BY a.nombre ASC`,
        [instId]
      );
      return res.status(200).json(rows);
    }
    const actual = cargarAcademicMemoria();
    const carreraMap = new Map(actual.carreras.map((c: any) => [String(c.id), c.nombre]));
    const enMemoria = actual.asignaturas.map((a: any) => ({
      ...a,
      carrera_nombre: a.carrera_id ? carreraMap.get(String(a.carrera_id)) || null : null
    }));
    return res.status(200).json(enMemoria);
  } catch (error: any) {
    console.error('Error GET /api/asignaturas:', error);
    const actual = cargarAcademicMemoria();
    const carreraMap = new Map(actual.carreras.map((c: any) => [String(c.id), c.nombre]));
    return res.status(200).json(actual.asignaturas.map((a: any) => ({
      ...a,
      carrera_nombre: a.carrera_id ? carreraMap.get(String(a.carrera_id)) || null : null
    })));
  }
});

app.post('/api/asignaturas', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  try {
    const { nombre, carrera_id, codigo, semestre } = req.body;
    const instId = getEffectiveInstanciaId(req.user!);
    if (!nombre) {
      return res.status(400).json({ error: 'El campo nombre es requerido' });
    }

    const parsedCarreraId = parseForeignId(carrera_id);

    if (activePool) {
      const { rows } = await activePool.query(
        'INSERT INTO asignaturas (nombre, carrera_id, codigo, semestre, instancia_id) VALUES ($1, $2, $3, $4, $5::uuid) RETURNING *',
        [String(nombre).trim(), parsedCarreraId, codigo ? String(codigo).trim() : null, Number(semestre) || 1, instId]
      );
      return res.status(201).json(rows[0]);
    }

    const data = cargarAcademicMemoria();
    const newId = data.asignaturas.length > 0
      ? Math.max(...data.asignaturas.map((a: any) => Number(a.id) || 0)) + 1
      : 1;
    const item = { id: newId, nombre: String(nombre).trim(), carrera_id: parsedCarreraId, codigo: codigo ? String(codigo).trim() : '', semestre: Number(semestre) || 1 };
    data.asignaturas.push(item);
    guardarAcademicMemoria(data);
    return res.status(201).json(item);
  } catch (error: any) {
    console.error('Error POST /api/asignaturas:', error);
    return res.status(500).json({ error: error.message || 'Error al crear asignatura' });
  }
});

// 6. RUTAS PARA DOCENTE_ASIGNATURA
app.get('/api/docente_asignatura', authenticateToken, async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    if (activePool) {
      const { rows } = await activePool.query(
        `SELECT da.*, a.nombre AS asignatura_nombre
         FROM docente_asignatura da
         LEFT JOIN asignaturas a ON da.asignatura_id = a.id
         WHERE da.instancia_id = $1::uuid
         ORDER BY da.id ASC`,
        [instId]
      );
      return res.status(200).json(rows);
    }
    const actual = cargarAcademicMemoria();
    const asigMap = new Map((actual.asignaturas || []).map((a: any) => [String(a.id), a.nombre]));
    const enMemoria = (actual.docente_asignatura || []).map((da: any) => ({
      ...da,
      asignatura_nombre: asigMap.get(String(da.asignatura_id)) || 'Sin asignatura'
    }));
    return res.status(200).json(enMemoria);
  } catch (error: any) {
    console.error('Error GET /api/docente_asignatura:', error);
    const actual = cargarAcademicMemoria();
    const asigMap = new Map((actual.asignaturas || []).map((a: any) => [String(a.id), a.nombre]));
    return res.status(200).json((actual.docente_asignatura || []).map((da: any) => ({
      ...da,
      asignatura_nombre: asigMap.get(String(da.asignatura_id)) || 'Sin asignatura'
    })));
  }
});

app.post('/api/docente_asignatura', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  try {
    const { docente_nombre, docente_id, asignatura_id, seccion } = req.body;
    const instId = getEffectiveInstanciaId(req.user!);
    if ((!docente_nombre && !docente_id) || !asignatura_id) {
      return res.status(400).json({ error: 'docente y asignatura_id son requeridos' });
    }

    const asigIdVal = parseForeignId(asignatura_id);
    let docIdVal: string | null = docente_id && isUuidString(String(docente_id)) ? String(docente_id).trim() : null;
    let docNombreVal = docente_nombre ? String(docente_nombre).trim() : '';

    if (activePool && docIdVal && !docNombreVal) {
      const uRes = await activePool.query('SELECT nombre_completo FROM usuarios WHERE id = $1::uuid AND instancia_id = $2::uuid LIMIT 1', [docIdVal, instId]);
      docNombreVal = uRes.rows[0]?.nombre_completo || '';
    }

    if (activePool) {
      const { rows } = await activePool.query(
        'INSERT INTO docente_asignatura (docente_id, docente_nombre, asignatura_id, seccion, instancia_id) VALUES ($1::uuid, $2, $3, $4, $5::uuid) RETURNING *',
        [docIdVal, docNombreVal, asigIdVal, seccion ? String(seccion).trim() : 'Sección 1', instId]
      );
      return res.status(201).json(rows[0]);
    }

    const data = cargarAcademicMemoria();
    const newId = data.docente_asignatura.length > 0
      ? Math.max(...data.docente_asignatura.map((d: any) => Number(d.id) || 0)) + 1
      : 1;
    const item = {
      id: newId,
      docente_id: docIdVal,
      docente_nombre: docNombreVal,
      asignatura_id: asigIdVal,
      seccion: seccion ? String(seccion).trim() : 'Sección 1'
    };
    data.docente_asignatura.push(item);
    guardarAcademicMemoria(data);
    return res.status(201).json(item);
  } catch (error: any) {
    console.error('Error POST /api/docente_asignatura:', error);
    return res.status(500).json({ error: error.message || 'Error al asignar docente' });
  }
});

// ==========================================
// RUTAS CRUD: DELETE Y PUT PARA ENTIDADES ACADÉMICAS
// ==========================================
const ALLOWED_ACADEMIC_TABLES = ['sedes', 'campus', 'facultades', 'carreras', 'asignaturas', 'docente_asignatura'] as const;

// ELIMINAR: DELETE /api/:tabla/:id
app.delete('/api/:tabla/:id', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  const { tabla, id } = req.params;
  const tablaNormalized = String(tabla).toLowerCase().trim();
  const instId = getEffectiveInstanciaId(req.user!);

  if (!ALLOWED_ACADEMIC_TABLES.includes(tablaNormalized as any)) {
    return res.status(400).json({ error: `Tabla no válida para eliminación: ${tabla}` });
  }

  try {
    if (activePool) {
      const result = await activePool.query(
        `DELETE FROM ${tablaNormalized} WHERE id = $1 AND instancia_id = $2::uuid RETURNING *`,
        [id, instId]
      );
      if (result.rows.length === 0) {
        return res.status(200).json({ success: true, message: 'Registro no encontrado o ya eliminado', id });
      }
      return res.status(200).json({ success: true, deleted: result.rows[0] });
    }

    // Fallback memoria local
    const data = cargarAcademicMemoria();
    if (Array.isArray((data as any)[tablaNormalized])) {
      (data as any)[tablaNormalized] = (data as any)[tablaNormalized].filter(
        (item: any) => String(item.id) !== String(id)
      );
      guardarAcademicMemoria(data);
    }
    return res.status(200).json({ success: true, id });
  } catch (error: any) {
    console.error(`Error DELETE /api/${tabla}/${id}:`, error);
    if (error?.code === '23503') {
      return res.status(409).json({ 
        error: 'No se puede eliminar este registro porque tiene elementos vinculados (dependencias en cascada).' 
      });
    }
    return res.status(500).json({ error: error.message || 'Error al eliminar registro' });
  }
});

// ACTUALIZAR: PUT /api/:tabla/:id
app.put('/api/:tabla/:id', authenticateToken, requireRoles('admin'), async (req: AuthRequest, res) => {
  const { tabla, id } = req.params;
  const tablaNormalized = String(tabla).toLowerCase().trim();
  const instId = getEffectiveInstanciaId(req.user!);

  if (!ALLOWED_ACADEMIC_TABLES.includes(tablaNormalized as any)) {
    return res.status(400).json({ error: `Tabla no válida para actualización: ${tabla}` });
  }

  try {
    if (tablaNormalized === 'sedes') {
      const { nombre, ciudad } = req.body;
      if (!nombre || !String(nombre).trim()) {
        return res.status(400).json({ error: 'El campo nombre es requerido' });
      }
      const nombreStr = String(nombre).trim();
      const ciudadStr = ciudad !== undefined ? String(ciudad).trim() : '';

      if (activePool) {
        const result = await activePool.query(
          'UPDATE sedes SET nombre = $1, ciudad = $2 WHERE id = $3 AND instancia_id = $4::uuid RETURNING *',
          [nombreStr, ciudadStr, id, instId]
        );
        if (result.rows.length === 0) {
          return res.status(404).json({ error: 'Sede no encontrada' });
        }
        return res.status(200).json(result.rows[0]);
      }

      const data = cargarAcademicMemoria();
      const idx = data.sedes.findIndex((s: any) => String(s.id) === String(id));
      if (idx !== -1) {
        data.sedes[idx] = { ...data.sedes[idx], nombre: nombreStr, ciudad: ciudadStr };
        guardarAcademicMemoria(data);
        return res.status(200).json(data.sedes[idx]);
      }
      return res.status(404).json({ error: 'Sede no encontrada' });
    }

    if (tablaNormalized === 'campus') {
      const { nombre, sede_id, direccion } = req.body;
      if (!nombre || !String(nombre).trim()) {
        return res.status(400).json({ error: 'El campo nombre es requerido' });
      }
      const nombreStr = String(nombre).trim();
      const sedeIdVal = sede_id || null;
      const dirStr = direccion !== undefined ? String(direccion).trim() : '';

      if (activePool) {
        const result = await activePool.query(
          'UPDATE campus SET nombre = $1, sede_id = $2, direccion = $3 WHERE id = $4 AND instancia_id = $5::uuid RETURNING *',
          [nombreStr, sedeIdVal, dirStr, id, instId]
        );
        if (result.rows.length === 0) {
          return res.status(404).json({ error: 'Campus no encontrado' });
        }
        return res.status(200).json(result.rows[0]);
      }

      const data = cargarAcademicMemoria();
      const idx = data.campus.findIndex((c: any) => String(c.id) === String(id));
      if (idx !== -1) {
        data.campus[idx] = { ...data.campus[idx], nombre: nombreStr, sede_id: sedeIdVal, direccion: dirStr };
        guardarAcademicMemoria(data);
        return res.status(200).json(data.campus[idx]);
      }
      return res.status(404).json({ error: 'Campus no encontrado' });
    }

    if (tablaNormalized === 'facultades') {
      const { nombre, campus_id } = req.body;
      if (!nombre || !String(nombre).trim()) {
        return res.status(400).json({ error: 'El campo nombre es requerido' });
      }
      const nombreStr = String(nombre).trim();
      const campusIdVal = campus_id || null;

      if (activePool) {
        const result = await activePool.query(
          'UPDATE facultades SET nombre = $1, campus_id = $2 WHERE id = $3 AND instancia_id = $4::uuid RETURNING *',
          [nombreStr, campusIdVal, id, instId]
        );
        if (result.rows.length === 0) {
          return res.status(404).json({ error: 'Facultad no encontrada' });
        }
        return res.status(200).json(result.rows[0]);
      }

      const data = cargarAcademicMemoria();
      const idx = data.facultades.findIndex((f: any) => String(f.id) === String(id));
      if (idx !== -1) {
        data.facultades[idx] = { ...data.facultades[idx], nombre: nombreStr, campus_id: campusIdVal };
        guardarAcademicMemoria(data);
        return res.status(200).json(data.facultades[idx]);
      }
      return res.status(404).json({ error: 'Facultad no encontrada' });
    }

    if (tablaNormalized === 'carreras') {
      const { nombre, facultad_id, codigo } = req.body;
      if (!nombre || !String(nombre).trim()) {
        return res.status(400).json({ error: 'El campo nombre es requerido' });
      }
      const nombreStr = String(nombre).trim();
      const facIdVal = facultad_id || null;
      const codStr = codigo !== undefined ? String(codigo).trim() : '';

      if (activePool) {
        const result = await activePool.query(
          'UPDATE carreras SET nombre = $1, facultad_id = $2, codigo = $3 WHERE id = $4 AND instancia_id = $5::uuid RETURNING *',
          [nombreStr, facIdVal, codStr, id, instId]
        );
        if (result.rows.length === 0) {
          return res.status(404).json({ error: 'Carrera no encontrada' });
        }
        return res.status(200).json(result.rows[0]);
      }

      const data = cargarAcademicMemoria();
      const idx = data.carreras.findIndex((c: any) => String(c.id) === String(id));
      if (idx !== -1) {
        data.carreras[idx] = { ...data.carreras[idx], nombre: nombreStr, facultad_id: facIdVal, codigo: codStr };
        guardarAcademicMemoria(data);
        return res.status(200).json(data.carreras[idx]);
      }
      return res.status(404).json({ error: 'Carrera no encontrada' });
    }

    if (tablaNormalized === 'asignaturas') {
      const { nombre, carrera_id, codigo, semestre } = req.body;
      if (!nombre || !String(nombre).trim()) {
        return res.status(400).json({ error: 'El campo nombre es requerido' });
      }
      const nombreStr = String(nombre).trim();
      const carIdVal = carrera_id || null;
      const codStr = codigo !== undefined ? String(codigo).trim() : '';
      const semVal = semestre !== undefined ? Number(semestre) || 1 : 1;

      if (activePool) {
        const result = await activePool.query(
          'UPDATE asignaturas SET nombre = $1, carrera_id = $2, codigo = $3, semestre = $4 WHERE id = $5 AND instancia_id = $6::uuid RETURNING *',
          [nombreStr, carIdVal, codStr, semVal, id, instId]
        );
        if (result.rows.length === 0) {
          return res.status(404).json({ error: 'Asignatura no encontrada' });
        }
        return res.status(200).json(result.rows[0]);
      }

      const data = cargarAcademicMemoria();
      const idx = data.asignaturas.findIndex((a: any) => String(a.id) === String(id));
      if (idx !== -1) {
        data.asignaturas[idx] = { ...data.asignaturas[idx], nombre: nombreStr, carrera_id: carIdVal, codigo: codStr, semestre: semVal };
        guardarAcademicMemoria(data);
        return res.status(200).json(data.asignaturas[idx]);
      }
      return res.status(404).json({ error: 'Asignatura no encontrada' });
    }

    if (tablaNormalized === 'docente_asignatura') {
      const { docente_nombre, asignatura_id, seccion } = req.body;
      if (!docente_nombre || !String(docente_nombre).trim()) {
        return res.status(400).json({ error: 'El nombre del docente es requerido' });
      }
      const docStr = String(docente_nombre).trim();
      const asigIdVal = asignatura_id || null;
      const secStr = seccion !== undefined ? String(seccion).trim() : 'Sección 1';

      if (activePool) {
        const result = await activePool.query(
          'UPDATE docente_asignatura SET docente_nombre = $1, asignatura_id = $2, seccion = $3 WHERE id = $4 AND instancia_id = $5::uuid RETURNING *',
          [docStr, asigIdVal, secStr, id, instId]
        );
        if (result.rows.length === 0) {
          return res.status(404).json({ error: 'Asignación no encontrada' });
        }
        return res.status(200).json(result.rows[0]);
      }

      const data = cargarAcademicMemoria();
      const idx = data.docente_asignatura.findIndex((d: any) => String(d.id) === String(id));
      if (idx !== -1) {
        data.docente_asignatura[idx] = { ...data.docente_asignatura[idx], docente_nombre: docStr, asignatura_id: asigIdVal, seccion: secStr };
        guardarAcademicMemoria(data);
        return res.status(200).json(data.docente_asignatura[idx]);
      }
      return res.status(404).json({ error: 'Asignación no encontrada' });
    }

    return res.status(400).json({ error: `Tabla ${tabla} no configurada para actualización` });
  } catch (error: any) {
    console.error(`Error PUT /api/${tabla}/${id}:`, error);
    return res.status(500).json({ error: error.message || 'Error al actualizar registro' });
  }
});

app.post('/api/resultados', authenticateToken, async (req: AuthRequest, res) => {
  const {
    prueba_id,
    alumno_rut,
    puntaje_obtenido,
    nota,
    respuestas_alumno,
    forma
  } = req.body;
  const instId = getEffectiveInstanciaId(req.user!);

  try {
    const allowed = await canAccessPrueba(req.user!, String(prueba_id));
    if (!allowed) {
      return res.status(403).json({ error: 'No tienes permiso sobre esta evaluación.' });
    }

    const quota = await checkReviewQuota(instId, 1);
    if (!quota.ok) {
      return res.status(403).json({ code: 'QUOTA_EXCEEDED', error: quota.message });
    }

    const query = `
      INSERT INTO resultados (
        prueba_id, alumno_rut, puntaje_obtenido, nota, respuestas_alumno, forma, instancia_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::uuid) RETURNING *;
    `;
    const values = [
      prueba_id,
      alumno_rut,
      puntaje_obtenido,
      nota,
      JSON.stringify(respuestas_alumno),
      forma,
      instId
    ];
    const result = await pool.query(query, values);
    await recordReviewUsage(instId, String(prueba_id), req.user!.id, 1, 'individual');
    res.status(201).json({ success: true, data: result.rows[0] });
  } catch (error) {
    console.error("Error guardando resultado:", error);
    res.status(500).json({ success: false, error: "Error interno" });
  }
});

app.get('/api/resultados', authenticateToken, async (req: AuthRequest, res) => {
  const { prueba_id } = req.query;
  if (!prueba_id || typeof prueba_id !== 'string') {
    return res.status(400).json({ error: 'prueba_id es requerido' });
  }

  try {
    const allowed = await canAccessPrueba(req.user!, prueba_id);
    if (!allowed) {
      return res.status(403).json({ error: 'No tienes permiso para ver resultados de esta evaluación.' });
    }

    const result = await pool.query(
      'SELECT * FROM resultados WHERE prueba_id = $1 ORDER BY fecha_escaneo DESC, alumno_rut ASC',
      [prueba_id]
    );
    res.json(result.rows);
  } catch (error: any) {
    console.error("Error consultando resultados:", error);
    res.status(500).json({ error: "Error interno al obtener resultados: " + error.message });
  }
});

// Ruta para guardar un LOTE completo de resultados (Reemplaza los anteriores)
app.post('/api/resultados/lote', authenticateToken, async (req: AuthRequest, res) => {
  const { prueba_id, resultados } = req.body;
  const instId = getEffectiveInstanciaId(req.user!);

  if (!prueba_id || !Array.isArray(resultados) || resultados.length === 0) {
    return res.status(400).json({ error: 'Datos de lote inválidos o vacíos.' });
  }

  const allowed = await canAccessPrueba(req.user!, String(prueba_id));
  if (!allowed) {
    return res.status(403).json({ error: 'No tienes permiso para guardar resultados en esta evaluación.' });
  }

  const quota = await checkReviewQuota(instId, resultados.length);
  if (!quota.ok) {
    return res.status(403).json({ code: 'QUOTA_EXCEEDED', error: quota.message });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN'); // Iniciar transacción

    // Obtener pauta, cantidad de preguntas y nivel de exigencia para calcular puntaje y nota
    const pruebaRes = await client.query(
      'SELECT pauta_respuestas, cantidad_preguntas, nivel_exigencia, instancia_id::text AS instancia_id FROM pruebas WHERE id = $1',
      [prueba_id]
    );
    if (pruebaRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Prueba no encontrada para guardar el lote.' });
    }

    const pruebaRow = pruebaRes.rows[0];
    const targetInstId = pruebaRow.instancia_id || instId;

    // 1. ELIMINAMOS los resultados anteriores de esta prueba
    await client.query('DELETE FROM resultados WHERE prueba_id = $1', [prueba_id]);

    // 2. Construimos el INSERT masivo ajustado al esquema multi-instancia
    const valuesPlaceholders: string[] = [];
    const valuesParams: any[] = [];
    let paramIndex = 1;

    resultados.forEach((item: any) => {
      const forma = item.forma || 'A';
      const respuestas = Array.isArray(item.respuestas) ? item.respuestas : [];
      const evalRow = evaluarResultadoFila(
        { forma, respuestas_alumno: respuestas, puntajes_manuales: {} },
        pruebaRow
      );

      valuesPlaceholders.push(`($${paramIndex}, $${paramIndex + 1}, $${paramIndex + 2}, $${paramIndex + 3}, $${paramIndex + 4}, $${paramIndex + 5}, $${paramIndex + 6}::uuid)`);
      valuesParams.push(
        prueba_id,
        item.rut,
        JSON.stringify(respuestas),
        forma,
        evalRow.puntajeObtenido,
        evalRow.notaFinal,
        targetInstId
      );
      paramIndex += 7;
    });

    const query = `
      INSERT INTO resultados (
        prueba_id, alumno_rut, respuestas_alumno, forma, puntaje_obtenido, nota, instancia_id
      ) VALUES ${valuesPlaceholders.join(', ')}
    `;

    await client.query(query, valuesParams);
    await client.query('COMMIT'); // Confirmar transacción

    await recordReviewUsage(targetInstId, String(prueba_id), req.user!.id, resultados.length, 'lote');

    res.status(201).json({ success: true, message: 'Lote guardado exitosamente', cantidad: resultados.length });
  } catch (error: any) {
    await client.query('ROLLBACK'); // Cancelar todo si hay error
    console.error("Error guardando lote de resultados:", error);
    res.status(500).json({ error: "Error en BD: " + error.message });
  } finally {
    client.release();
  }
});

// ==========================================
// DIMENSIÓN 1: ANALÍTICA DETALLADA POR PRUEBA
// ==========================================
// NUEVA RUTA: Guardar puntaje manual de una pregunta y recalcular puntaje/nota en BD
app.post('/api/resultados/:id/puntaje-manual', authenticateToken, async (req: AuthRequest, res) => {
  const { id } = req.params;
  const { pregunta_num, puntos } = req.body;
  const preguntaNum = Number.parseInt(String(pregunta_num), 10);

  if (!Number.isFinite(preguntaNum) || preguntaNum < 1) {
    return res.status(400).json({ error: 'Número de pregunta inválido.' });
  }

  try {
    const existingRes = await pool.query('SELECT * FROM resultados WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ error: 'Resultado no encontrado.' });
    }
    const existingRow = existingRes.rows[0];

    const allowed = await canAccessPrueba(req.user!, String(existingRow.prueba_id));
    if (!allowed) {
      return res.status(403).json({ error: 'No tienes permiso para modificar resultados de esta evaluación.' });
    }

    const pruebaRes = await pool.query('SELECT * FROM pruebas WHERE id = $1', [existingRow.prueba_id]);
    if (pruebaRes.rows.length === 0) {
      return res.status(404).json({ error: 'Prueba asociada no encontrada.' });
    }
    const pruebaRow = pruebaRes.rows[0];
    const pautaForma = obtenerPautaDeForma(pruebaRow.pauta_respuestas || {}, existingRow.forma || 'A');
    const cfg = parsePreguntaConfig(pautaForma[String(preguntaNum)] ?? pautaForma[preguntaNum]);

    const esVacio = puntos === null || puntos === undefined || String(puntos).trim() === '';
    let updatedManualRes;

    if (esVacio) {
      updatedManualRes = await pool.query(
        `UPDATE resultados
         SET puntajes_manuales = COALESCE(puntajes_manuales, '{}'::jsonb) - $1
         WHERE id = $2
         RETURNING *`,
        [String(preguntaNum), id]
      );
    } else {
      const puntosNum = Number(puntos);
      if (!Number.isFinite(puntosNum) || puntosNum < 0) {
        return res.status(400).json({ error: 'El puntaje debe ser un número mayor o igual a 0.' });
      }
      const puntosClamped = Math.min(cfg.puntos, Math.max(0, Number(puntosNum.toFixed(2))));

      updatedManualRes = await pool.query(
        `UPDATE resultados
         SET puntajes_manuales = jsonb_set(
           COALESCE(puntajes_manuales, '{}'::jsonb),
           ARRAY[$1],
           to_jsonb($2::numeric)
         )
         WHERE id = $3
         RETURNING *`,
        [String(preguntaNum), puntosClamped, id]
      );
    }

    const updatedRow = updatedManualRes.rows[0];
    const evalRow = evaluarResultadoFila(updatedRow, pruebaRow);

    const finalRes = await pool.query(
      `UPDATE resultados
       SET puntaje_obtenido = $1, nota = $2
       WHERE id = $3
       RETURNING *`,
      [evalRow.puntajeObtenido, evalRow.notaFinal, id]
    );

    return res.json({
      success: true,
      data: finalRes.rows[0],
      puntaje_obtenido: evalRow.puntajeObtenido,
      puntaje_total: evalRow.puntajeTotalPosible,
      nota: evalRow.notaFinal,
    });
  } catch (error: any) {
    console.error('Error guardando puntaje manual:', error);
    return res.status(500).json({ error: 'Error interno guardando puntaje.' });
  }
});

// RUTA ACTUALIZADA: Estadísticas de la prueba
app.get('/api/estadisticas/prueba/:prueba_id', authenticateToken, async (req: AuthRequest, res) => {
  const { prueba_id } = req.params;

  try {
    const allowed = await canAccessPrueba(req.user!, prueba_id);
    if (!allowed) {
      return res.status(403).json({ error: 'No tienes permiso para ver las estadísticas de esta prueba.' });
    }

    const pruebaRes = await pool.query('SELECT * FROM pruebas WHERE id = $1', [prueba_id]);
    if (pruebaRes.rows.length === 0) {
      return res.status(404).json({ error: 'Prueba no encontrada.' });
    }

    const prueba = pruebaRes.rows[0];
    const resultadosRes = await pool.query(
      `SELECT r.*, COALESCE(a.nombre_completo, '') AS nombre_alumno, a.curso_id
       FROM resultados r
       LEFT JOIN alumnos a ON a.rut = r.alumno_rut AND a.instancia_id = r.instancia_id
       WHERE r.prueba_id = $1
       ORDER BY r.nota DESC, r.alumno_rut ASC`,
      [prueba_id]
    );

    const filas = resultadosRes.rows;
    const totalEvaluados = filas.length;
    const cantidadPreguntas = Number(prueba.cantidad_preguntas) || 0;
    const cantidadAlternativas = Math.min(5, Math.max(4, Number(prueba.cantidad_alternativas) || 5));
    const letrasAlternativas = ['A', 'B', 'C', 'D', 'E'].slice(0, cantidadAlternativas);
    const pautaCompleta = prueba.pauta_respuestas || {};
    const rawExigencia = Number(prueba.nivel_exigencia ?? 0.6);
    const nivelExigencia = rawExigencia > 1 ? rawExigencia / 100 : rawExigencia;

    let sumaNotas = 0;
    let notaMaxima = 0;
    let notaMinima = 7.0;
    const notasCalculadas: number[] = [];

    const filasEvaluadas: Array<{
      raw: any;
      evalRow: ReturnType<typeof evaluarResultadoFila>;
      matrizItem: any;
    }> = filas.map((fila: any) => {
      const evalRow = evaluarResultadoFila(fila, prueba);
      sumaNotas += evalRow.notaFinal;
      if (evalRow.notaFinal > notaMaxima) notaMaxima = evalRow.notaFinal;
      if (evalRow.notaFinal < notaMinima) notaMinima = evalRow.notaFinal;
      notasCalculadas.push(evalRow.notaFinal);

      return {
        raw: fila,
        evalRow,
        matrizItem: {
          id: fila.id,
          alumno_rut: fila.alumno_rut,
          nombre_alumno: fila.nombre_alumno || 'Sin registro en nómina',
          forma: evalRow.forma,
          puntaje_obtenido: evalRow.puntajeObtenido,
          puntaje_total: evalRow.puntajeTotalPosible,
          nota: evalRow.notaFinal,
          fecha_escaneo: fila.fecha_escaneo,
          celdas: evalRow.celdas,
        },
      };
    });

    // Ordenamos matriz por nota recalculada descendente, puntaje y RUT
    const matriz = [...filasEvaluadas]
      .sort((a, b) => {
        if (b.evalRow.notaFinal !== a.evalRow.notaFinal) return b.evalRow.notaFinal - a.evalRow.notaFinal;
        if (b.evalRow.puntajeObtenido !== a.evalRow.puntajeObtenido) return b.evalRow.puntajeObtenido - a.evalRow.puntajeObtenido;
        return String(a.raw.alumno_rut || '').localeCompare(String(b.raw.alumno_rut || ''));
      })
      .map((item) => item.matrizItem);

    // 2. KPIs Generales
    const aprobados = notasCalculadas.filter((n) => n >= 4.0).length;
    const kpis = {
      total_evaluados: totalEvaluados,
      promedio: totalEvaluados > 0 ? Number((sumaNotas / totalEvaluados).toFixed(2)) : 0,
      nota_maxima: totalEvaluados > 0 ? Number(notaMaxima.toFixed(1)) : 0,
      nota_minima: totalEvaluados > 0 ? Number(notaMinima.toFixed(1)) : 0,
      aprobados,
      reprobados: totalEvaluados - aprobados,
      tasa_aprobacion: totalEvaluados > 0 ? Number(((aprobados / totalEvaluados) * 100).toFixed(1)) : 0,
      nivel_exigencia: Number((nivelExigencia * 100).toFixed(0)),
    };

    // 3. Histograma
    const rangos = [
      { rango: '1.0 - 1.9', min: 1.0, max: 1.999, estado: 'reprobado' },
      { rango: '2.0 - 2.9', min: 2.0, max: 2.999, estado: 'reprobado' },
      { rango: '3.0 - 3.9', min: 3.0, max: 3.999, estado: 'reprobado' },
      { rango: '4.0 - 4.9', min: 4.0, max: 4.999, estado: 'aprobado' },
      { rango: '5.0 - 5.9', min: 5.0, max: 5.999, estado: 'aprobado' },
      { rango: '6.0 - 7.0', min: 6.0, max: 7.001, estado: 'aprobado' },
    ];
    const histograma = rangos.map((r) => ({
      rango: r.rango,
      estado: r.estado,
      cantidad: notasCalculadas.filter((n) => n >= r.min && n <= r.max).length,
    }));

    // 4. Análisis Psicométrico (ordenado usando notas recalculadas)
    const ordenadosPorNota = [...filasEvaluadas].sort((a, b) => {
      if (b.evalRow.notaFinal !== a.evalRow.notaFinal) return b.evalRow.notaFinal - a.evalRow.notaFinal;
      return b.evalRow.puntajeObtenido - a.evalRow.puntajeObtenido;
    });
    const n27 = totalEvaluados >= 4 ? Math.max(1, Math.round(totalEvaluados * 0.27)) : totalEvaluados >= 2 ? 1 : 0;
    const grupoSuperior = n27 > 0 ? ordenadosPorNota.slice(0, n27) : [];
    const grupoInferior = n27 > 0 ? ordenadosPorNota.slice(totalEvaluados - n27) : [];

    const logroPreguntaDeEvaluacion = (item: typeof filasEvaluadas[number], numPregunta: number): number => {
      const celda = item.evalRow.celdas[numPregunta - 1];
      if (!celda) return 0;
      if (celda.estado === 'correcta') return 1;
      if (celda.estado === 'desarrollo') {
        if (celda.puntaje_manual === null || celda.puntos <= 0) return 0;
        return Math.min(1, celda.puntaje_manual / celda.puntos);
      }
      return 0;
    };

    const pautaBase = obtenerPautaDeForma(pautaCompleta, 'A');
    let puntajeTotalPruebaBase = 0;

    const preguntas = Array.from({ length: cantidadPreguntas }, (_, idx) => {
      const numPregunta = idx + 1;
      const cfgBase = parsePreguntaConfig(pautaBase[String(numPregunta)] ?? pautaBase[numPregunta]);
      if (!cfgBase.anulada) {
        puntajeTotalPruebaBase += cfgBase.puntos;
      }

      const conteo: Record<string, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, '-': 0, '*': 0 };
      let totalCorrectas = 0;
      let sumaLogro = 0;

      filasEvaluadas.forEach((item) => {
        const respArray = Array.isArray(item.raw.respuestas_alumno) ? item.raw.respuestas_alumno : [];
        const marcadaRaw = String(respArray[idx] || '-').trim().toUpperCase();
        if (marcadaRaw === '*' || marcadaRaw === '-') conteo[marcadaRaw]++;
        else if (letrasAlternativas.includes(marcadaRaw)) conteo[marcadaRaw]++;
        else conteo['-']++;

        const celda = item.evalRow.celdas[idx];
        if (celda?.estado === 'correcta') totalCorrectas++;
        sumaLogro += logroPreguntaDeEvaluacion(item, numPregunta);
      });

      const distribucion: Record<string, { count: number; pct: number }> = {};
      [...letrasAlternativas, '-', '*'].forEach((op) => {
        const c = conteo[op] || 0;
        distribucion[op] = { count: c, pct: totalEvaluados > 0 ? Number(((c / totalEvaluados) * 100).toFixed(1)) : 0 };
      });

      const indiceDificultad = totalEvaluados > 0
        ? Number((sumaLogro / totalEvaluados).toFixed(2))
        : 0;

      let indiceDiscriminacion = 0;
      if (n27 > 0) {
        const supProm = grupoSuperior.reduce((acc, it) => acc + logroPreguntaDeEvaluacion(it, numPregunta), 0) / n27;
        const infProm = grupoInferior.reduce((acc, it) => acc + logroPreguntaDeEvaluacion(it, numPregunta), 0) / n27;
        indiceDiscriminacion = Number((supProm - infProm).toFixed(2));
      }

      return {
        numero: numPregunta,
        respuesta_correcta: cfgBase.correcta || '-',
        puntos: cfgBase.puntos,
        tipo: cfgBase.tipo,
        anulada: cfgBase.anulada,
        total_correctas: totalCorrectas,
        indice_dificultad: cfgBase.anulada ? 0 : indiceDificultad,
        indice_discriminacion: cfgBase.anulada ? 0 : indiceDiscriminacion,
        distribucion,
      };
    });

    return res.json({
      prueba: {
        id: prueba.id,
        nombre: prueba.nombre,
        asignatura_nombre: prueba.asignatura_nombre,
        nombre_docente: prueba.nombre_docente,
        cantidad_preguntas: cantidadPreguntas,
        puntaje_total: Number(puntajeTotalPruebaBase.toFixed(2)),
        cantidad_alternativas: cantidadAlternativas,
        cantidad_formas: Number(prueba.cantidad_formas) || 1,
        nivel_exigencia: nivelExigencia,
        pauta_respuestas: pautaCompleta,
      },
      kpis,
      histograma,
      preguntas,
      matriz,
    });
  } catch (error: any) {
    console.error("Error en GET /api/estadisticas/prueba/:prueba_id:", error);
    return res.status(500).json({ error: "Error interno calculando analítica de prueba: " + error.message });
  }
});

// ==========================================
// DIMENSIÓN 2: ANALÍTICA GLOBAL (CON RBAC)
// ==========================================
app.get('/api/estadisticas/docente', authenticateToken, async (req: AuthRequest, res) => {
  const { docente_id, fecha_inicio, fecha_fin, asignatura_id, curso_id } = req.query;
  const user = req.user!;

  const isUuid = (val: unknown): val is string =>
    typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());

  try {
    const buildFilters = (includeFechaResultado: boolean) => {
      const scope = buildPruebaScopeSql(user, 'p', 1);
      const conditions: string[] = [scope.sql];
      const params: any[] = [...scope.params];
      let idx = params.length + 1;

      if (user.rol !== 'docente' && typeof docente_id === 'string' && docente_id.trim() !== '' && docente_id.trim() !== 'all') {
        const docVal = docente_id.trim();
        if (isUuid(docVal)) {
          conditions.push(`(
            p.docente_id = $${idx}::uuid
            OR c.docente_id = $${idx}::uuid
            OR EXISTS (
              SELECT 1 FROM docente_asignatura da
              WHERE da.docente_id = $${idx}::uuid AND da.asignatura_id = p.asignatura_id
            )
            OR p.nombre_docente ILIKE (
              SELECT '%' || u.nombre_completo || '%' FROM usuarios u WHERE u.id = $${idx}::uuid LIMIT 1
            )
          )`);
          params.push(docVal);
          idx++;
        } else {
          conditions.push(`p.nombre_docente ILIKE $${idx}`);
          params.push(`%${docVal}%`);
          idx++;
        }
      }

      if (typeof asignatura_id === 'string' && asignatura_id.trim() !== '' && asignatura_id.trim() !== 'all') {
        const asigVal = asignatura_id.trim();
        if (isUuid(asigVal)) {
          conditions.push(`(p.asignatura_id = $${idx}::uuid OR asig.id = $${idx}::uuid)`);
          params.push(asigVal);
          idx++;
        } else {
          conditions.push(`COALESCE(asig.nombre, p.asignatura_nombre, 'General') = $${idx}`);
          params.push(asigVal);
          idx++;
        }
      }

      if (typeof curso_id === 'string' && curso_id.trim() !== '' && curso_id.trim() !== 'all') {
        const cursoVal = curso_id.trim();
        if (isUuid(cursoVal)) {
          conditions.push(`c.id = $${idx}::uuid`);
          params.push(cursoVal);
          idx++;
        } else {
          conditions.push(`COALESCE(c.nombre, p.asignatura_nombre, 'Sin curso') = $${idx}`);
          params.push(cursoVal);
          idx++;
        }
      }

      const dateCol = includeFechaResultado
        ? 'COALESCE(r.fecha_escaneo, p.creado_en)'
        : 'p.creado_en';

      if (typeof fecha_inicio === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha_inicio.trim())) {
        conditions.push(`${dateCol} >= $${idx}::date`);
        params.push(fecha_inicio.trim());
        idx++;
      }

      if (typeof fecha_fin === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fecha_fin.trim())) {
        conditions.push(`${dateCol} < ($${idx}::date + INTERVAL '1 day')`);
        params.push(fecha_fin.trim());
        idx++;
      }

      return { whereSql: conditions.join(' AND '), params };
    };

    const filterConRes = buildFilters(true);

    const gestionSql = `
      SELECT
        COUNT(DISTINCT p.id)::int AS total_pruebas,
        COUNT(r.id)::int AS total_hojas,
        COALESCE(ROUND(AVG(r.nota)::numeric, 2), 0)::float AS promedio_general,
        COALESCE(
          ROUND(
            (100.0 * SUM(CASE WHEN r.nota >= 4.0 THEN 1 ELSE 0 END) / NULLIF(COUNT(r.id), 0))::numeric,
            1
          ),
          0
        )::float AS tasa_aprobacion_general
      FROM pruebas p
      LEFT JOIN asignaturas asig ON asig.id = p.asignatura_id
      LEFT JOIN resultados r ON r.prueba_id = p.id
      LEFT JOIN alumnos al ON al.rut = r.alumno_rut AND al.instancia_id = p.instancia_id
      LEFT JOIN cursos c ON c.id = al.curso_id
      WHERE ${filterConRes.whereSql};
    `;

    const rankingSql = `
      SELECT
        COALESCE(c.id::text, p.asignatura_nombre, 'sin-curso') AS curso_id,
        COALESCE(c.nombre, p.asignatura_nombre, 'Curso sin asignar') AS curso_nombre,
        COALESCE(c.anio_academico::text, EXTRACT(YEAR FROM COALESCE(p.creado_en, CURRENT_TIMESTAMP))::text) AS anio_academico,
        COUNT(DISTINCT p.id)::int AS total_pruebas,
        COUNT(r.id)::int AS total_hojas,
        COUNT(DISTINCT r.alumno_rut)::int AS total_alumnos,
        COALESCE(ROUND(AVG(r.nota)::numeric, 2), 0)::float AS promedio_notas,
        COALESCE(
          ROUND(
            (100.0 * SUM(CASE WHEN r.nota >= 4.0 THEN 1 ELSE 0 END) / NULLIF(COUNT(r.id), 0))::numeric,
            1
          ),
          0
        )::float AS tasa_aprobacion
      FROM resultados r
      INNER JOIN pruebas p ON p.id = r.prueba_id
      LEFT JOIN asignaturas asig ON asig.id = p.asignatura_id
      LEFT JOIN alumnos al ON al.rut = r.alumno_rut AND al.instancia_id = p.instancia_id
      LEFT JOIN cursos c ON c.id = al.curso_id
      WHERE ${filterConRes.whereSql}
      GROUP BY
        COALESCE(c.id::text, p.asignatura_nombre, 'sin-curso'),
        COALESCE(c.nombre, p.asignatura_nombre, 'Curso sin asignar'),
        COALESCE(c.anio_academico::text, EXTRACT(YEAR FROM COALESCE(p.creado_en, CURRENT_TIMESTAMP))::text)
      ORDER BY promedio_notas DESC, tasa_aprobacion DESC;
    `;

    const evolucionSql = `
      SELECT
        p.id::text AS prueba_id,
        p.nombre AS prueba_nombre,
        COALESCE(asig.nombre, p.asignatura_nombre, 'General') AS asignatura_nombre,
        TO_CHAR(DATE(COALESCE(MAX(r.fecha_escaneo), p.creado_en)), 'YYYY-MM-DD') AS fecha,
        COUNT(r.id)::int AS total_hojas,
        COALESCE(ROUND(AVG(r.nota)::numeric, 2), 0)::float AS promedio_notas,
        COALESCE(
          ROUND(
            (100.0 * SUM(CASE WHEN r.nota >= 4.0 THEN 1 ELSE 0 END) / NULLIF(COUNT(r.id), 0))::numeric,
            1
          ),
          0
        )::float AS tasa_aprobacion
      FROM pruebas p
      LEFT JOIN asignaturas asig ON asig.id = p.asignatura_id
      INNER JOIN resultados r ON r.prueba_id = p.id
      LEFT JOIN alumnos al ON al.rut = r.alumno_rut AND al.instancia_id = p.instancia_id
      LEFT JOIN cursos c ON c.id = al.curso_id
      WHERE ${filterConRes.whereSql}
      GROUP BY p.id, p.nombre, COALESCE(asig.nombre, p.asignatura_nombre, 'General'), p.creado_en
      ORDER BY COALESCE(MAX(r.fecha_escaneo), p.creado_en) ASC;
    `;

    const alumnosBaseSql = `
      WITH resumen_alumnos AS (
        SELECT
          r.alumno_rut AS rut,
          COALESCE(NULLIF(MAX(al.nombre_completo), ''), 'Alumno no registrado') AS nombre_completo,
          COALESCE(MAX(c.nombre), MAX(p.asignatura_nombre), 'Sin curso') AS curso_nombre,
          COUNT(r.id)::int AS evaluaciones_rendidas,
          ROUND(AVG(r.nota)::numeric, 2)::float AS promedio_nota,
          MIN(r.nota)::float AS nota_minima,
          MAX(r.nota)::float AS nota_maxima
        FROM resultados r
        INNER JOIN pruebas p ON p.id = r.prueba_id
        LEFT JOIN asignaturas asig ON asig.id = p.asignatura_id
        LEFT JOIN alumnos al ON al.rut = r.alumno_rut AND al.instancia_id = p.instancia_id
        LEFT JOIN cursos c ON c.id = al.curso_id
        WHERE ${filterConRes.whereSql}
        GROUP BY r.alumno_rut
      )
    `;

    const destacadosSql = `${alumnosBaseSql} SELECT * FROM resumen_alumnos ORDER BY promedio_nota DESC, evaluaciones_rendidas DESC LIMIT 10;`;
    const enRiesgoSql = `${alumnosBaseSql} SELECT * FROM resumen_alumnos WHERE promedio_nota < 4.0 ORDER BY promedio_nota ASC, evaluaciones_rendidas DESC;`;

    // Catálogo de filtros disponibles acotado según el rol e instancia del usuario
    const scopeFiltros = buildPruebaScopeSql(user, 'p', 1);
    const instIdDoc = getEffectiveInstanciaId(user);
    let usuariosFiltroSql = `SELECT id::text AS id, nombre_completo AS nombre FROM usuarios WHERE instancia_id = $1::uuid AND rol = 'docente'`;
    const usuariosFiltroParams: any[] = [instIdDoc];
    if (user.rol === 'docente' && !user.es_super_admin) {
      usuariosFiltroSql = `SELECT id::text AS id, nombre_completo AS nombre FROM usuarios WHERE id = $1::uuid AND instancia_id = $2::uuid`;
      usuariosFiltroParams.length = 0;
      usuariosFiltroParams.push(user.id, instIdDoc);
    } else if ((user.rol === 'jefe_carrera' || user.rol === 'director') && !user.es_super_admin && user.carrera_id) {
      usuariosFiltroSql = `SELECT id::text AS id, nombre_completo AS nombre FROM usuarios WHERE carrera_id = $1::uuid AND instancia_id = $2::uuid`;
      usuariosFiltroParams.length = 0;
      usuariosFiltroParams.push(user.carrera_id, instIdDoc);
    } else if (user.rol === 'decano' && !user.es_super_admin && user.facultad_id) {
      usuariosFiltroSql = `
        SELECT u.id::text AS id, u.nombre_completo AS nombre
        FROM usuarios u
        LEFT JOIN carreras ca ON ca.id = u.carrera_id
        WHERE u.instancia_id = $2::uuid AND (u.facultad_id = $1::uuid OR ca.facultad_id = $1::uuid)`;
      usuariosFiltroParams.length = 0;
      usuariosFiltroParams.push(user.facultad_id, instIdDoc);
    }

    const [gestionRes, rankingRes, evolucionRes, destacadosRes, enRiesgoRes, docentesCatalogRes, docentesPruebasRes, asigCatalogRes, cursosCatalogRes] = await Promise.all([
      pool.query(gestionSql, filterConRes.params),
      pool.query(rankingSql, filterConRes.params),
      pool.query(evolucionSql, filterConRes.params),
      pool.query(destacadosSql, filterConRes.params),
      pool.query(enRiesgoSql, filterConRes.params),
      pool.query(usuariosFiltroSql, usuariosFiltroParams),
      pool.query(
        `SELECT DISTINCT COALESCE(p.docente_id::text, p.nombre_docente) AS id, p.nombre_docente AS nombre
         FROM pruebas p
         WHERE ${scopeFiltros.sql} AND p.nombre_docente IS NOT NULL AND p.nombre_docente <> ''`,
        scopeFiltros.params
      ),
      pool.query(
        `SELECT DISTINCT COALESCE(a.id::text, p.asignatura_nombre) AS id, COALESCE(a.nombre, p.asignatura_nombre) AS nombre
         FROM pruebas p
         LEFT JOIN asignaturas a ON a.id = p.asignatura_id
         WHERE ${scopeFiltros.sql} AND COALESCE(a.nombre, p.asignatura_nombre) IS NOT NULL AND COALESCE(a.nombre, p.asignatura_nombre) <> ''`,
        scopeFiltros.params
      ),
      pool.query(`SELECT id::text AS id, nombre, anio_academico FROM cursos WHERE instancia_id = $1::uuid ORDER BY anio_academico DESC, nombre ASC`, [instIdDoc]),
    ]);

    const docMap = new Map<string, { id: string; nombre: string }>();
    [...docentesCatalogRes.rows, ...docentesPruebasRes.rows].forEach((d: any) => {
      if (d?.id && d?.nombre) {
        const key = String(d.nombre).trim().toLowerCase();
        if (!docMap.has(key) || isUuid(String(d.id))) {
          docMap.set(key, { id: String(d.id), nombre: String(d.nombre) });
        }
      }
    });

    const asigMap = new Map<string, { id: string; nombre: string }>();
    asigCatalogRes.rows.forEach((a: any) => {
      if (a?.id && a?.nombre) {
        asigMap.set(String(a.id), { id: String(a.id), nombre: String(a.nombre) });
      }
    });

    return res.json({
      metricas_gestion: gestionRes.rows[0] || {
        total_pruebas: 0,
        total_hojas: 0,
        promedio_general: 0,
        tasa_aprobacion_general: 0,
      },
      ranking_cursos: rankingRes.rows,
      evolucion_temporal: evolucionRes.rows,
      alumnos_destacados: destacadosRes.rows,
      alumnos_en_riesgo: enRiesgoRes.rows,
      filtros_disponibles: {
        docentes: Array.from(docMap.values()).sort((a, b) => a.nombre.localeCompare(b.nombre)),
        asignaturas: Array.from(asigMap.values()).sort((a, b) => a.nombre.localeCompare(b.nombre)),
        cursos: cursosCatalogRes.rows,
      },
    });
  } catch (error: any) {
    console.error("Error en GET /api/estadisticas/docente:", error);
    return res.status(500).json({ error: "Error interno calculando analítica docente: " + error.message });
  }
});

// ==========================================
// RUTA PARA VALIDAR SI UN RUT EXISTE EN LA BD (acotado por instancia)
// ==========================================
app.get('/api/alumnos/validar/:rut', authenticateToken, async (req: AuthRequest, res) => {
  const { rut } = req.params;
  const instId = getEffectiveInstanciaId(req.user!);

  try {
    const result = await pool.query(
      'SELECT * FROM alumnos WHERE rut = $1 AND instancia_id = $2::uuid',
      [rut, instId]
    );

    if (result.rows.length > 0) {
      res.json({ existe: true, alumno: result.rows[0] });
    } else {
      res.json({ existe: false });
    }
  } catch (error) {
    console.error("Error validando RUT:", error);
    res.status(500).json({ error: "Error interno" });
  }
});

const normalizarRutAlumno = (raw: any): string => {
  let clean = String(raw ?? '').trim().toUpperCase().replace(/\./g, '').replace(/\s+/g, '');
  if (!clean) return '';
  if (!clean.includes('-') && /^[0-9]+[0-9K]$/.test(clean) && clean.length >= 2) {
    clean = `${clean.slice(0, -1)}-${clean.slice(-1)}`;
  }
  return clean;
};

// ==========================================
// RUTA PARA LISTAR ALUMNOS DE LA INSTANCIA ACTUAL
// ==========================================
app.get('/api/alumnos', authenticateToken, requireRoles('admin', 'jefe_carrera', 'director', 'decano', 'docente'), async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  if (!instId || !isUuidString(instId)) {
    return res.json({ total: 0, items: [] });
  }

  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limitRaw = Number.parseInt(String(req.query.limit ?? '100'), 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(10, limitRaw)) : 100;

    const totalRes = await pool.query(
      `SELECT COUNT(*)::int AS total FROM alumnos WHERE instancia_id = $1::uuid`,
      [instId]
    );
    const total = Number(totalRes.rows[0]?.total ?? 0);

    let itemsRes;
    if (q) {
      const likeParam = `%${q}%`;
      itemsRes = await pool.query(
        `SELECT id, rut, nombre_completo
         FROM alumnos
         WHERE instancia_id = $1::uuid
           AND (
             translate(lower(nombre_completo), 'áéíóúüñ', 'aeiouun') LIKE translate(lower($2), 'áéíóúüñ', 'aeiouun')
             OR lower(replace(rut, '.', '')) LIKE lower(replace($2, '.', ''))
           )
         ORDER BY nombre_completo ASC
         LIMIT $3`,
        [instId, likeParam, limit]
      );
    } else {
      itemsRes = await pool.query(
        `SELECT id, rut, nombre_completo
         FROM alumnos
         WHERE instancia_id = $1::uuid
         ORDER BY nombre_completo ASC
         LIMIT $2`,
        [instId, limit]
      );
    }

    return res.json({ total, items: itemsRes.rows });
  } catch (error: any) {
    console.error("Error listando alumnos:", error);
    return res.status(500).json({ error: "Error interno al listar alumnos." });
  }
});

// ==========================================
// RUTA PARA ELIMINAR UN ALUMNO DE LA INSTANCIA ACTUAL
// ==========================================
app.delete('/api/alumnos/:id', authenticateToken, requireRoles('admin', 'jefe_carrera', 'director', 'decano'), async (req: AuthRequest, res) => {
  const { id } = req.params;
  const instId = getEffectiveInstanciaId(req.user!);
  if (!isUuidString(id) || !instId || !isUuidString(instId)) {
    return res.status(400).json({ error: "Identificador inválido." });
  }

  try {
    const result = await pool.query(
      `DELETE FROM alumnos WHERE id = $1::uuid AND instancia_id = $2::uuid RETURNING id`,
      [id, instId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Registro no encontrado en esta institución." });
    }
    return res.json({ success: true });
  } catch (error: any) {
    console.error("Error eliminando alumno:", error);
    return res.status(500).json({ error: "Error interno al eliminar registro." });
  }
});

// ==========================================
// RUTA PARA IMPORTAR ALUMNOS MASIVAMENTE (Optimizada, Deduplicada y por Instancia)
// ==========================================
app.post('/api/alumnos/importar', authenticateToken, requireRoles('admin', 'jefe_carrera', 'director', 'decano'), async (req: AuthRequest, res) => {
  const { alumnos } = req.body;
  const instId = getEffectiveInstanciaId(req.user!);

  if (!instId || !isUuidString(instId)) {
    return res.status(400).json({ error: "Instancia activa no válida para importar registros." });
  }

  if (!Array.isArray(alumnos) || alumnos.length === 0) {
    return res.status(400).json({ error: "No se recibieron registros válidos." });
  }

  try {
    const mapaUnicos = new Map<string, { rut: string; nombre_completo: string }>();
    for (const alumno of alumnos) {
      const rut = normalizarRutAlumno(alumno?.rut);
      const nombre_completo = String(alumno?.nombre_completo ?? '').trim().replace(/\s+/g, ' ');
      if (rut && nombre_completo) {
        mapaUnicos.set(rut, { rut, nombre_completo });
      }
    }
    const alumnosUnicos = Array.from(mapaUnicos.values());

    if (alumnosUnicos.length === 0) {
      return res.status(400).json({ error: "Ninguna fila contenía identificador y nombre completos válidos." });
    }

    const BATCH_SIZE = 1000;
    let procesados = 0;

    for (let i = 0; i < alumnosUnicos.length; i += BATCH_SIZE) {
      const batch = alumnosUnicos.slice(i, i + BATCH_SIZE);

      const valuesPlaceholders: string[] = [];
      const valuesParams: any[] = [];

      batch.forEach((alumno, index) => {
        const offset = index * 3;
        valuesPlaceholders.push(`($${offset + 1}, $${offset + 2}, $${offset + 3}::uuid)`);
        valuesParams.push(alumno.rut, alumno.nombre_completo, instId);
      });

      const query = `
        INSERT INTO alumnos (rut, nombre_completo, instancia_id)
        VALUES ${valuesPlaceholders.join(', ')}
        ON CONFLICT (instancia_id, rut) DO UPDATE
        SET nombre_completo = EXCLUDED.nombre_completo;
      `;

      const result = await pool.query(query, valuesParams);
      procesados += result.rowCount || 0;
    }

    const duplicadosEliminados = alumnos.length - alumnosUnicos.length;
    const mensajeExtra = duplicadosEliminados > 0
      ? ` (se omitieron ${duplicadosEliminados} filas duplicadas o incompletas)`
      : '';

    res.json({
      success: true,
      total_procesados: procesados,
      message: `Se procesaron ${procesados} registros en esta institución${mensajeExtra}.`
    });
  } catch (error: any) {
    console.error("Error en importación masiva:", error);
    res.status(500).json({ error: "Error interno al guardar en la base de datos: " + error.message });
  }
});

// Ruta para buscar alumnos por nombre o apellido (acotada por instancia)
app.get('/api/alumnos/buscar', authenticateToken, async (req: AuthRequest, res) => {
  const instId = getEffectiveInstanciaId(req.user!);
  try {
    const query = req.query.q as string;

    if (!query || query.trim().length < 3) {
      return res.json([]);
    }

    const palabras = query.trim().split(/\s+/);

    const condiciones = palabras.map((_, index) =>
      `translate(lower(nombre_completo), 'áéíóúüñ', 'aeiouun') LIKE translate(lower($${index + 2}), 'áéíóúüñ', 'aeiouun')`
    ).join(' AND ');

    const valores = [instId, ...palabras.map(p => `%${p}%`)];

    const result = await pool.query(
      `SELECT rut, nombre_completo AS nombre, '' AS apellido, '' AS carrera
       FROM alumnos
       WHERE instancia_id = $1::uuid AND ${condiciones}
       LIMIT 10`,
      valores
    );

    res.json(result.rows);
  } catch (error) {
    console.error("Error buscando alumnos:", error);
    res.status(500).json({ error: 'Error interno del servidor' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

const isDevBackend = Boolean(process.env.BACKEND_PORT);
if (!isDevBackend) {
  const distDir = path.join(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/')) {
        return res.sendFile(path.join(distDir, 'index.html'));
      }
      next();
    });
  }
}

// Exportamos la app para Vercel (Serverless)
export default app;

// Para AI Studio, Cloud Run o entorno local, levantamos el servidor tradicional (solo se omite en Vercel Serverless)
if (!process.env.VERCEL) {
  const PORT = Number(process.env.BACKEND_PORT || process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => console.log(`Backend en puerto ${PORT}`));
}