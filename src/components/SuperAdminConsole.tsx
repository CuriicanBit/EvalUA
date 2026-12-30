import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  GraduationCap,
  Loader2,
  LogIn,
  LogOut,
  Palette,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  School,
  Search,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Area,
  AreaChart,
} from 'recharts';
import { authFetch } from '../utils/authFetch';
import type { InstanciaAdminItem, InstanciaPublica, ModalidadInstancia } from '../types';

interface SuperAdminResumen {
  total_instancias: number;
  instancias_activas: number;
  instancias_por_vencer: number;
  instancias_vencidas: number;
  instancias_suspendidas: number;
  instancias_superior: number;
  instancias_escolar: number;
  total_usuarios: number;
  total_pruebas: number;
  total_revisiones_mes: number;
  total_revisiones_historico: number;
  alertas: Array<{
    id: string;
    nombre: string;
    slug: string;
    modalidad: ModalidadInstancia;
    estado_suscripcion: string;
    fecha_vencimiento: string | null;
    dias_restantes: number | null;
    dias_alerta_vencimiento: number;
  }>;
  consumo_por_instancia: Array<{
    nombre: string;
    institucion: string;
    revisiones_mes: number;
    limite_mes: number | null;
    usuarios: number;
  }>;
  serie_mensual: Array<{ mes: string; total: number }>;
}

interface SuperAdminConsoleProps {
  onClose?: () => void;
  onLogout?: () => void;
  mode?: 'page' | 'modal';
  activeInstanceId?: string | null;
  onEnterInstance: (inst: InstanciaPublica) => void;
  onInstancesChanged?: () => void;
}

const PALETA_PRESETS = [
  { label: 'Rojo Institucional', primario: '#DA291C', hover: '#B82116', secundario: '#3D3935', fondo: '#F3F3F3' },
  { label: 'Azul Marino', primario: '#1D4ED8', hover: '#1E40AF', secundario: '#1E293B', fondo: '#F4F6F9' },
  { label: 'Verde Académico', primario: '#0F766E', hover: '#115E59', secundario: '#1F2937', fondo: '#F3F6F5' },
  { label: 'Índigo Colegio', primario: '#3730A3', hover: '#312E81', secundario: '#1F2937', fondo: '#F4F4F8' },
  { label: 'Grafito Neutro', primario: '#334155', hover: '#1E293B', secundario: '#0F172A', fondo: '#F5F5F4' },
];

const slugifyClient = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

const formatDateShort = (dateStr?: string | null) => {
  if (!dateStr) return 'Sin vencimiento';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const getEstadoInfo = (estado: string, diasRestantes: number | null) => {
  switch (estado) {
    case 'activa':
      return {
        label: 'Activa',
        textClass: 'text-emerald-700',
        Icon: CheckCircle2,
      };
    case 'por_vencer':
      return {
        label: diasRestantes !== null ? `Por vencer (${diasRestantes}d)` : 'Por vencer',
        textClass: 'text-amber-700',
        Icon: CalendarClock,
      };
    case 'vencida':
      return {
        label: 'Vencida',
        textClass: 'text-red-700',
        Icon: XCircle,
      };
    case 'suspendida':
    default:
      return {
        label: 'Suspendida',
        textClass: 'text-slate-600',
        Icon: PauseCircle,
      };
  }
};

const renderUsageBar = (usado: number, limite: number | null) => {
  if (!limite) {
    return (
      <div className="space-y-1">
        <div className="flex items-baseline justify-between text-xs tabular-nums">
          <span className="font-semibold text-slate-900">{usado.toLocaleString('es-CL')}</span>
          <span className="text-[11px] text-slate-500">Ilimitado</span>
        </div>
        <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div className="h-full bg-slate-300 rounded-full" style={{ width: usado > 0 ? '20%' : '0%' }} />
        </div>
      </div>
    );
  }
  const pct = Math.min(100, Math.round((usado / limite) * 100));
  const barColor = pct >= 95 ? 'bg-red-600' : pct >= 80 ? 'bg-amber-500' : 'bg-slate-700';
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between text-xs tabular-nums">
        <span className={`font-semibold ${pct >= 95 ? 'text-red-700' : 'text-slate-900'}`}>
          {usado.toLocaleString('es-CL')}
          <span className="font-normal text-slate-500"> / {limite.toLocaleString('es-CL')}</span>
        </span>
        <span className="text-[11px] text-slate-500">{pct}%</span>
      </div>
      <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};

interface FormState {
  nombre: string;
  slug: string;
  nombre_app: string;
  subtitulo: string;
  modalidad: ModalidadInstancia;
  logo_url: string;
  color_primario: string;
  color_primario_hover: string;
  color_secundario: string;
  color_fondo: string;
  plan_nombre: string;
  suscripcion_activa: boolean;
  fecha_inicio: string;
  fecha_vencimiento: string;
  dias_alerta_vencimiento: string;
  max_usuarios: string;
  max_revisiones_mes: string;
  contacto_nombre: string;
  contacto_email: string;
  notas_admin: string;
  admin_nombre: string;
  admin_email: string;
  admin_password: string;
}

const emptyForm = (): FormState => ({
  nombre: '',
  slug: '',
  nombre_app: '',
  subtitulo: 'Evaluación y lectura automática.',
  modalidad: 'escolar',
  logo_url: '',
  color_primario: '#1D4ED8',
  color_primario_hover: '#1E40AF',
  color_secundario: '#1E293B',
  color_fondo: '#F4F6F9',
  plan_nombre: 'Colegio Base',
  suscripcion_activa: true,
  fecha_inicio: new Date().toISOString().slice(0, 10),
  fecha_vencimiento: '',
  dias_alerta_vencimiento: '15',
  max_usuarios: '30',
  max_revisiones_mes: '1500',
  contacto_nombre: '',
  contacto_email: '',
  notas_admin: '',
  admin_nombre: '',
  admin_email: '',
  admin_password: '',
});

export const SuperAdminConsole: React.FC<SuperAdminConsoleProps> = ({
  onClose,
  onLogout,
  mode = 'modal',
  activeInstanceId,
  onEnterInstance,
  onInstancesChanged,
}) => {
  const isPage = mode === 'page';
  const [tab, setTab] = useState<'instancias' | 'consumo'>('instancias');
  const [instancias, setInstancias] = useState<InstanciaAdminItem[]>([]);
  const [resumen, setResumen] = useState<SuperAdminResumen | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [filtroModalidad, setFiltroModalidad] = useState<'todas' | ModalidadInstancia>('todas');
  const [filtroEstado, setFiltroEstado] = useState<'todos' | 'activa' | 'por_vencer' | 'vencida' | 'suspendida'>('todos');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InstanciaAdminItem | null>(null);
  const [modalSection, setModalSection] = useState<'identidad' | 'plan' | 'admin'>('identidad');
  const [form, setForm] = useState<FormState>(emptyForm);
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Busy row / delete confirm
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<InstanciaAdminItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const notify = (msg: string, isErr = false) => {
    if (isErr) {
      setErrorMsg(msg);
      setTimeout(() => setErrorMsg(''), 4500);
    } else {
      setSuccessMsg(msg);
      setTimeout(() => setSuccessMsg(''), 4000);
    }
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [resInst, resRes] = await Promise.all([
        authFetch('/api/superadmin/instancias'),
        authFetch('/api/superadmin/resumen'),
      ]);
      if (!resInst.ok) {
        const j = await resInst.json().catch(() => ({}));
        throw new Error(j.error || 'No se pudieron cargar las instancias.');
      }
      const listData = await resInst.json();
      setInstancias(Array.isArray(listData) ? listData : []);
      if (resRes.ok) {
        setResumen(await resRes.json());
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al cargar datos globales.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredInstancias = useMemo(() => {
    return instancias.filter((item) => {
      if (filtroModalidad !== 'todas' && item.modalidad !== filtroModalidad) return false;
      if (filtroEstado !== 'todos' && item.estado_suscripcion !== filtroEstado) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${item.nombre} ${item.nombre_app} ${item.slug} ${item.plan_nombre} ${item.contacto_email || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [instancias, filtroModalidad, filtroEstado, search]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setSlugTouched(false);
    setModalSection('identidad');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (inst: InstanciaAdminItem, initialSection: 'identidad' | 'plan' = 'identidad') => {
    setEditing(inst);
    setForm({
      nombre: inst.nombre || '',
      slug: inst.slug || '',
      nombre_app: inst.nombre_app || '',
      subtitulo: inst.subtitulo || 'Evaluación y lectura automática.',
      modalidad: inst.modalidad || 'superior',
      logo_url: inst.logo_url || '',
      color_primario: inst.color_primario || '#DA291C',
      color_primario_hover: inst.color_primario_hover || '#B82116',
      color_secundario: inst.color_secundario || '#3D3935',
      color_fondo: inst.color_fondo || '#F3F3F3',
      plan_nombre: inst.plan_nombre || 'Institucional',
      suscripcion_activa: inst.suscripcion_activa !== false,
      fecha_inicio: inst.fecha_inicio ? String(inst.fecha_inicio).slice(0, 10) : '',
      fecha_vencimiento: inst.fecha_vencimiento ? String(inst.fecha_vencimiento).slice(0, 10) : '',
      dias_alerta_vencimiento: String(inst.dias_alerta_vencimiento ?? 15),
      max_usuarios: inst.max_usuarios !== null && inst.max_usuarios !== undefined ? String(inst.max_usuarios) : '',
      max_revisiones_mes: inst.max_revisiones_mes !== null && inst.max_revisiones_mes !== undefined ? String(inst.max_revisiones_mes) : '',
      contacto_nombre: inst.contacto_nombre || '',
      contacto_email: inst.contacto_email || '',
      notas_admin: inst.notas_admin || '',
      admin_nombre: '',
      admin_email: '',
      admin_password: '',
    });
    setSlugTouched(true);
    setModalSection(initialSection);
    setFormError('');
    setModalOpen(true);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setFormError('Solo se permiten imágenes PNG, JPG o WEBP (no SVG).');
      return;
    }
    if (file.size > 500 * 1024) {
      setFormError('El logo no puede superar los 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, logo_url: reader.result as string }));
        setFormError('');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');

    if (!form.nombre.trim()) {
      setFormError('El nombre de la institución es obligatorio.');
      setModalSection('identidad');
      return;
    }

    const payload: any = {
      nombre: form.nombre.trim(),
      slug: (form.slug || slugifyClient(form.nombre)).trim(),
      nombre_app: form.nombre_app.trim() || form.nombre.trim(),
      subtitulo: form.subtitulo.trim() || 'Evaluación y lectura automática.',
      modalidad: form.modalidad,
      logo_url: form.logo_url.trim() || null,
      color_primario: form.color_primario,
      color_primario_hover: form.color_primario_hover,
      color_secundario: form.color_secundario,
      color_fondo: form.color_fondo,
      plan_nombre: form.plan_nombre.trim() || (form.modalidad === 'escolar' ? 'Colegio Base' : 'Educación Superior'),
      suscripcion_activa: form.suscripcion_activa,
      fecha_inicio: form.fecha_inicio || null,
      fecha_vencimiento: form.fecha_vencimiento || null,
      dias_alerta_vencimiento: form.dias_alerta_vencimiento === '' ? 15 : Number(form.dias_alerta_vencimiento),
      max_usuarios: form.max_usuarios.trim() === '' ? null : Number(form.max_usuarios),
      max_revisiones_mes: form.max_revisiones_mes.trim() === '' ? null : Number(form.max_revisiones_mes),
      contacto_nombre: form.contacto_nombre.trim() || null,
      contacto_email: form.contacto_email.trim() || null,
      notas_admin: form.notas_admin.trim() || null,
    };

    if (!editing && form.admin_email.trim()) {
      if (!form.admin_password || form.admin_password.length < 6) {
        setFormError('La contraseña del administrador inicial debe tener al menos 6 caracteres.');
        setModalSection('admin');
        return;
      }
      payload.admin_inicial = {
        nombre: form.admin_nombre.trim() || `Administrador ${form.nombre.trim()}`,
        email: form.admin_email.trim(),
        password: form.admin_password,
      };
    }

    setSaving(true);
    try {
      const url = editing
        ? `/api/superadmin/instancias/${encodeURIComponent(editing.id)}`
        : '/api/superadmin/instancias';
      const res = await authFetch(url, {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || `Error ${res.status} al guardar la instancia.`);
      }
      setModalOpen(false);
      await loadData();
      onInstancesChanged?.();
      notify(editing ? 'Instancia actualizada correctamente.' : 'Instancia creada y lista para su uso.');
    } catch (err: any) {
      setFormError(err.message || 'Error al guardar la instancia.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSuscripcion = async (inst: InstanciaAdminItem) => {
    setBusyId(inst.id);
    try {
      const res = await authFetch(`/api/superadmin/instancias/${encodeURIComponent(inst.id)}/suscripcion`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suscripcion_activa: !inst.suscripcion_activa }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'No se pudo cambiar el estado.');
      await loadData();
      onInstancesChanged?.();
      notify(inst.suscripcion_activa ? `Suscripción suspendida: ${inst.nombre}` : `Suscripción reactivada: ${inst.nombre}`);
    } catch (err: any) {
      notify(err.message, true);
    } finally {
      setBusyId(null);
    }
  };

  const handleExtendDays = async (inst: InstanciaAdminItem | { id: string; nombre: string }, days: number) => {
    setBusyId(inst.id);
    try {
      const res = await authFetch(`/api/superadmin/instancias/${encodeURIComponent(inst.id)}/suscripcion`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extender_dias: days, suscripcion_activa: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'No se pudo extender la suscripción.');
      await loadData();
      onInstancesChanged?.();
      notify(`Suscripción de ${inst.nombre} extendida +${days} días.`);
    } catch (err: any) {
      notify(err.message, true);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!toDelete || deleting) return;
    setDeleting(true);
    try {
      const res = await authFetch(`/api/superadmin/instancias/${encodeURIComponent(toDelete.id)}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'No se pudo eliminar la instancia.');
      const deletedName = toDelete.nombre;
      setToDelete(null);
      await loadData();
      onInstancesChanged?.();
      notify(`Instancia "${deletedName}" eliminada.`);
    } catch (err: any) {
      setToDelete(null);
      notify(err.message, true);
    } finally {
      setDeleting(false);
    }
  };

  const copyLink = async (inst: InstanciaAdminItem) => {
    const link = `${window.location.origin}/${encodeURIComponent(inst.slug)}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(inst.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      notify(`Enlace: ${link}`);
    }
  };

  return (
    <div
      className={
        isPage
          ? 'min-h-screen bg-slate-50 flex flex-col'
          : 'fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5'
      }
    >
      <div
        className={
          isPage
            ? 'bg-slate-50 w-full flex-1 flex flex-col max-w-7xl mx-auto border-x border-slate-200/80'
            : 'bg-slate-50 w-full max-w-6xl max-h-[94vh] rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden'
        }
      >
        {/* Header */}
        <div className="px-6 py-4 bg-white border-b border-slate-200 flex items-center justify-between shrink-0 gap-4 sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/App_icon_with_answer_grid_6426c2fb_c73a0705.png"
              alt="EvalUA"
              className="w-9 h-9 rounded-lg object-contain bg-white border border-slate-200 shrink-0"
            />
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight truncate">
                {isPage ? 'EvalUA · Administración Global' : 'Gestión de Instancias y Suscripciones'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Personalización por cliente, modalidad educativa, control de cuotas y alertas de vencimiento
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              title="Actualizar"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva instancia</span>
            </button>
            {isPage && onLogout ? (
              <button
                type="button"
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                title="Cerrar sesión"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Salir</span>
              </button>
            ) : onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                title="Cerrar consola"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Notifications */}
        {successMsg && (
          <div className="bg-emerald-50 border-b border-emerald-200 px-6 py-2 text-xs font-medium text-emerald-800 flex items-center gap-2 shrink-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="bg-red-50 border-b border-red-200 px-6 py-2 text-xs font-medium text-red-800 flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Navigation tabs */}
        <div className="bg-white border-b border-slate-200 px-6 flex items-center gap-6 shrink-0">
          <button
            type="button"
            onClick={() => setTab('instancias')}
            className={`py-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 ${
              tab === 'instancias'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Instancias ({instancias.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('consumo')}
            className={`py-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap flex items-center gap-2 ${
              tab === 'consumo'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Uso y Monetización</span>
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Instancias activas
              </p>
              <p className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {resumen?.instancias_activas ?? 0}
                <span className="text-sm font-normal text-slate-400"> / {resumen?.total_instancias ?? instancias.length}</span>
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {resumen?.instancias_superior ?? 0} Superior · {resumen?.instancias_escolar ?? 0} Escolar
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Alertas de suscripción
              </p>
              <p className={`mt-1.5 text-2xl font-bold tabular-nums ${(resumen?.alertas?.length ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                {resumen?.alertas?.length ?? 0}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {resumen?.instancias_por_vencer ?? 0} por vencer · {(resumen?.instancias_vencidas ?? 0) + (resumen?.instancias_suspendidas ?? 0)} inactivas
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Usuarios totales
              </p>
              <p className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {(resumen?.total_usuarios ?? 0).toLocaleString('es-CL')}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {(resumen?.total_pruebas ?? 0).toLocaleString('es-CL')} evaluaciones creadas
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Revisiones del mes
              </p>
              <p className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {(resumen?.total_revisiones_mes ?? 0).toLocaleString('es-CL')}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {(resumen?.total_revisiones_historico ?? 0).toLocaleString('es-CL')} acumuladas
              </p>
            </div>
          </div>

          {/* Subscription Alerts Panel */}
          {resumen && resumen.alertas.length > 0 && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Suscripciones que requieren atención ({resumen.alertas.length})</span>
              </div>
              <div className="divide-y divide-amber-200/70">
                {resumen.alertas.map((al) => {
                  const full = instancias.find((i) => i.id === al.id);
                  return (
                    <div key={al.id} className="py-2 first:pt-1 last:pb-0 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900">{al.nombre}</span>
                        <span className="text-slate-500 mx-1.5">·</span>
                        <span className="text-amber-800 font-medium">
                          {al.estado_suscripcion === 'suspendida'
                            ? 'Suscripción suspendida'
                            : al.estado_suscripcion === 'vencida'
                            ? `Vencida el ${formatDateShort(al.fecha_vencimiento)}`
                            : `Vence en ${al.dias_restantes} ${al.dias_restantes === 1 ? 'día' : 'días'} (${formatDateShort(al.fecha_vencimiento)})`}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === al.id}
                          onClick={() => void handleExtendDays(al, 30)}
                          className="px-2.5 py-1 bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Renovar +30d
                        </button>
                        {full && (
                          <button
                            type="button"
                            onClick={() => openEdit(full, 'plan')}
                            className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-md transition-colors cursor-pointer"
                          >
                            Gestionar
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 1: INSTANCIAS DIRECTORY */}
          {tab === 'instancias' && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              {/* Filter bar */}
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Buscar por institución, slug o plan..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-slate-400 text-slate-800"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={filtroModalidad}
                    onChange={(e) => setFiltroModalidad(e.target.value as any)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-slate-400"
                  >
                    <option value="todas">Todas las modalidades</option>
                    <option value="superior">Educación Superior</option>
                    <option value="escolar">Básica y Media</option>
                  </select>
                  <select
                    value={filtroEstado}
                    onChange={(e) => setFiltroEstado(e.target.value as any)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-slate-400"
                  >
                    <option value="todos">Todos los estados</option>
                    <option value="activa">Activas</option>
                    <option value="por_vencer">Por vencer</option>
                    <option value="vencida">Vencidas</option>
                    <option value="suspendida">Suspendidas</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
                      <th className="py-2.5 px-4 font-semibold">Institución / Enlace</th>
                      <th className="py-2.5 px-3 font-semibold">Modalidad</th>
                      <th className="py-2.5 px-3 font-semibold">Estado / Vencimiento</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[130px]">Usuarios</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[140px]">Revisiones / mes</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loading && instancias.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-500">
                          <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-slate-400" />
                          Cargando instancias...
                        </td>
                      </tr>
                    ) : filteredInstancias.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-slate-500">
                          No se encontraron instancias con esos filtros.
                        </td>
                      </tr>
                    ) : (
                      filteredInstancias.map((inst) => {
                        const est = getEstadoInfo(inst.estado_suscripcion, inst.dias_restantes);
                        const EstIcon = est.Icon;
                        const isCurrent = activeInstanceId === inst.id;
                        return (
                          <tr key={inst.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-3">
                                {inst.logo_url ? (
                                  <img
                                    src={inst.logo_url}
                                    alt={inst.nombre}
                                    referrerPolicy="no-referrer"
                                    className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0 bg-white"
                                  />
                                ) : (
                                  <div
                                    className="w-8 h-8 rounded-lg flex items-center justify-center text-white font-bold text-xs shrink-0"
                                    style={{ backgroundColor: inst.color_primario || '#1D4ED8' }}
                                  >
                                    {(inst.nombre_app || inst.nombre).slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-semibold text-slate-900 truncate max-w-[200px]">
                                      {inst.nombre}
                                    </span>
                                    {inst.es_default && (
                                      <span className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
                                        · Matriz
                                      </span>
                                    )}
                                    {isCurrent && (
                                      <span className="text-[10px] font-semibold text-slate-700">
                                        (actual)
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span className="font-mono text-[11px] text-slate-500 truncate">
                                      /{inst.slug}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void copyLink(inst)}
                                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                      title="Copiar enlace directo"
                                    >
                                      {copiedId === inst.id ? (
                                        <Check className="w-3 h-3 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                    <a
                                      href={`/${encodeURIComponent(inst.slug)}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-slate-400 hover:text-slate-700"
                                      title="Abrir inicio de sesión de esta instancia"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                                {inst.modalidad === 'escolar' ? (
                                  <School className="w-3.5 h-3.5 text-slate-500" />
                                ) : (
                                  <GraduationCap className="w-3.5 h-3.5 text-slate-500" />
                                )}
                                <span>{inst.modalidad === 'escolar' ? 'Básica y Media' : 'Superior'}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">{inst.plan_nombre}</div>
                            </td>

                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className={`inline-flex items-center gap-1.5 font-semibold ${est.textClass}`}>
                                <EstIcon className="w-3.5 h-3.5 shrink-0" />
                                <span>{est.label}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                                {formatDateShort(inst.fecha_vencimiento)}
                                <span className="text-slate-400"> · aviso {inst.dias_alerta_vencimiento}d</span>
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              {renderUsageBar(inst.uso.usuarios, inst.max_usuarios)}
                            </td>

                            <td className="py-3 px-3">
                              {renderUsageBar(inst.uso.revisiones_mes, inst.max_revisiones_mes)}
                            </td>

                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => onEnterInstance(inst)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors cursor-pointer"
                                  title="Entrar a gestionar esta instancia"
                                >
                                  <LogIn className="w-3 h-3" />
                                  <span>Entrar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEdit(inst, 'identidad')}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer border border-slate-200"
                                  title="Personalizar y configurar"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === inst.id}
                                  onClick={() => void handleToggleSuscripcion(inst)}
                                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer border border-slate-200 disabled:opacity-50"
                                  title={inst.suscripcion_activa ? 'Suspender suscripción' : 'Reactivar suscripción'}
                                >
                                  {inst.suscripcion_activa ? (
                                    <PauseCircle className="w-3.5 h-3.5" />
                                  ) : (
                                    <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                                  )}
                                </button>
                                {!inst.es_default && (
                                  <button
                                    type="button"
                                    onClick={() => setToDelete(inst)}
                                    className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors cursor-pointer border border-red-200"
                                    title="Eliminar instancia"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: USO Y MONETIZACIÓN */}
          {tab === 'consumo' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white rounded-xl border border-slate-200 p-5">
                  <h3 className="text-sm font-bold text-slate-900">Revisiones del mes por instancia</h3>
                  <p className="text-xs text-slate-500 mt-0.5 mb-4">
                    Consumo facturable registrado durante el mes calendario actual
                  </p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={resumen?.consumo_por_instancia || []} margin={{ top: 8, right: 8, left: -12, bottom: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="nombre" tick={{ fontSize: 11, fill: '#475569' }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                        <Tooltip
                          contentStyle={{ fontSize: '12px', borderRadius: '8px', borderColor: '#CBD5E1' }}
                          formatter={(val: any) => [Number(val).toLocaleString('es-CL'), 'Revisiones']}
                        />
                        <Bar dataKey="revisiones_mes" fill="#1E293B" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 p-5">
                  <h3 className="text-sm font-bold text-slate-900">Evolución de revisiones (últimos 6 meses)</h3>
                  <p className="text-xs text-slate-500 mt-0.5 mb-4">
                    Volumen agregado procesado en todas las instancias
                  </p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={resumen?.serie_mensual || []} margin={{ top: 8, right: 8, left: -12, bottom: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="mes" tick={{ fontSize: 11, fill: '#475569' }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                        <Tooltip
                          contentStyle={{ fontSize: '12px', borderRadius: '8px', borderColor: '#CBD5E1' }}
                          formatter={(val: any) => [Number(val).toLocaleString('es-CL'), 'Revisiones']}
                        />
                        <Area type="monotone" dataKey="total" stroke="#1E293B" fill="#CBD5E1" fillOpacity={0.5} strokeWidth={2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Renewal & Quota management table */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Control de planes y renovaciones rápidas</h3>
                    <p className="text-xs text-slate-500">
                      Extiende vigencias o ajusta cuotas de usuarios y revisiones mensuales por cliente
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
                        <th className="py-2.5 px-4 font-semibold">Instancia / Plan</th>
                        <th className="py-2.5 px-3 font-semibold">Usuarios</th>
                        <th className="py-2.5 px-3 font-semibold">Rev. mes</th>
                        <th className="py-2.5 px-3 font-semibold">Rev. totales</th>
                        <th className="py-2.5 px-3 font-semibold">Vencimiento</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Renovar / Editar</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {instancias.map((inst) => (
                        <tr key={inst.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{inst.nombre}</div>
                            <div className="text-[11px] text-slate-500">{inst.plan_nombre}</div>
                          </td>
                          <td className="py-3 px-3 tabular-nums">
                            {inst.uso.usuarios} / {inst.max_usuarios ?? '∞'}
                          </td>
                          <td className="py-3 px-3 tabular-nums font-medium">
                            {inst.uso.revisiones_mes.toLocaleString('es-CL')} /{' '}
                            {inst.max_revisiones_mes !== null ? inst.max_revisiones_mes.toLocaleString('es-CL') : '∞'}
                          </td>
                          <td className="py-3 px-3 tabular-nums text-slate-600">
                            {inst.uso.revisiones_total.toLocaleString('es-CL')}
                          </td>
                          <td className="py-3 px-3 tabular-nums text-slate-700">
                            {formatDateShort(inst.fecha_vencimiento)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busyId === inst.id}
                                onClick={() => void handleExtendDays(inst, 30)}
                                className="px-2 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded cursor-pointer disabled:opacity-50"
                              >
                                +30d
                              </button>
                              <button
                                type="button"
                                disabled={busyId === inst.id}
                                onClick={() => void handleExtendDays(inst, 180)}
                                className="px-2 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded cursor-pointer disabled:opacity-50"
                              >
                                +180d
                              </button>
                              <button
                                type="button"
                                disabled={busyId === inst.id}
                                onClick={() => void handleExtendDays(inst, 365)}
                                className="px-2 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded cursor-pointer disabled:opacity-50"
                              >
                                +1 año
                              </button>
                              <button
                                type="button"
                                onClick={() => openEdit(inst, 'plan')}
                                className="px-2 py-1 text-[11px] font-semibold border border-slate-200 hover:bg-slate-50 text-slate-700 rounded cursor-pointer"
                              >
                                Cuotas
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-white border-t border-slate-200 flex items-center justify-between text-xs text-slate-500 shrink-0">
          <span>Consola central de administración SaaS</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold rounded-lg cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>

      {/* CREATE / EDIT MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-60 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white w-full max-w-3xl max-h-[92vh] rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editing ? `Editar instancia: ${editing.nombre}` : 'Nueva instancia para cliente'}
                </h3>
                <p className="text-xs text-slate-500">
                  Configura la identidad visual, modalidad educativa, cuotas y vigencia
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>

            {/* Section tabs */}
            <div className="px-6 bg-slate-50 border-b border-slate-200 flex items-center gap-5 shrink-0">
              <button
                type="button"
                onClick={() => setModalSection('identidad')}
                className={`py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                  modalSection === 'identidad'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Palette className="w-3.5 h-3.5" />
                <span>Identidad y Modalidad</span>
              </button>
              <button
                type="button"
                onClick={() => setModalSection('plan')}
                className={`py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                  modalSection === 'plan'
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>Plan, Cuotas y Suscripción</span>
              </button>
              {!editing && (
                <button
                  type="button"
                  onClick={() => setModalSection('admin')}
                  className={`py-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
                    modalSection === 'admin'
                      ? 'border-slate-900 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Admin inicial (opcional)</span>
                </button>
              )}
            </div>

            <form onSubmit={handleSaveForm} className="flex-1 overflow-y-auto flex flex-col">
              <div className="p-6 space-y-5 flex-1">
                {formError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                {modalSection === 'identidad' && (
                  <div className="space-y-4">
                    {/* Live Brand Preview */}
                    <div
                      className="rounded-xl border border-slate-200 p-4 space-y-3"
                      style={{ backgroundColor: form.color_fondo || '#F4F6F9' }}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Vista previa de marca
                      </p>
                      <div
                        className="bg-white rounded-lg border border-slate-200 px-4 py-2.5 flex items-center justify-between shadow-2xs"
                        style={{ borderTop: `3px solid ${form.color_primario}` }}
                      >
                        <div className="flex items-center gap-2.5">
                          {form.logo_url ? (
                            <img
                              src={form.logo_url}
                              alt="Vista previa logo"
                              className="w-8 h-8 rounded-lg object-cover border border-slate-200"
                            />
                          ) : (
                            <div
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-white font-bold text-xs"
                              style={{ backgroundColor: form.color_primario }}
                            >
                              {(form.nombre_app || form.nombre || 'EV').slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <div
                              className="text-sm font-extrabold leading-tight"
                              style={{ color: form.color_secundario }}
                            >
                              {form.nombre_app || form.nombre || 'Nombre de la App'}
                            </div>
                            <div className="text-[10px] text-slate-500 leading-tight">
                              {form.subtitulo || 'Evaluación y lectura automática.'}
                            </div>
                          </div>
                        </div>
                        <span
                          className="px-2.5 py-1 rounded-md text-[11px] font-semibold text-white"
                          style={{ backgroundColor: form.color_primario }}
                        >
                          Nueva prueba
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Nombre de la institución *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Ej: Colegio San Agustín"
                          value={form.nombre}
                          onChange={(e) => {
                            const val = e.target.value;
                            setForm((prev) => ({
                              ...prev,
                              nombre: val,
                              slug: !slugTouched ? slugifyClient(val) : prev.slug,
                            }));
                          }}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Identificador URL (slug) *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="colegio-san-agustin"
                          value={form.slug}
                          onChange={(e) => {
                            setSlugTouched(true);
                            setForm((prev) => ({ ...prev, slug: slugifyClient(e.target.value) }));
                          }}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                        <p className="text-[10px] text-slate-500 mt-1 font-mono">
                          Acceso directo: /{form.slug || 'mi-colegio'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Nombre visible de la app
                        </label>
                        <input
                          type="text"
                          placeholder="Ej: EvalSanAgustín"
                          value={form.nombre_app}
                          onChange={(e) => setForm({ ...form, nombre_app: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Subtítulo</label>
                        <input
                          type="text"
                          value={form.subtitulo}
                          onChange={(e) => setForm({ ...form, subtitulo: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                    </div>

                    {/* Modalidad Selector */}
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Modalidad educativa *
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, modalidad: 'escolar' })}
                          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                            form.modalidad === 'escolar'
                              ? 'border-slate-900 bg-slate-50'
                              : 'border-slate-200 hover:bg-slate-50/50'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                            <School className="w-4 h-4" />
                            <span>Educación Básica y Media</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Establecimientos, Ciclos/Niveles, Cursos, Jefe de UTP y Profesores.
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, modalidad: 'superior' })}
                          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                            form.modalidad === 'superior'
                              ? 'border-slate-900 bg-slate-50'
                              : 'border-slate-200 hover:bg-slate-50/50'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                            <GraduationCap className="w-4 h-4" />
                            <span>Educación Superior</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Sedes, Campus, Facultades, Carreras, Decanos y Docentes.
                          </p>
                        </button>
                      </div>
                    </div>

                    {/* Logo upload / URL */}
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Logo institucional (PNG, JPG o WEBP máx. 500 KB, o URL https://)
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          placeholder="https://... o /assets/... o sube un archivo"
                          value={form.logo_url.startsWith('data:') ? '(Imagen subida localmente)' : form.logo_url}
                          onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
                          className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleLogoUpload}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Subir logo</span>
                        </button>
                        {form.logo_url && (
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, logo_url: '' })}
                            className="px-2.5 py-2 text-xs text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                          >
                            Quitar
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Colors */}
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-slate-700">Paleta de colores</label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {PALETA_PRESETS.map((p) => (
                            <button
                              key={p.label}
                              type="button"
                              onClick={() =>
                                setForm((prev) => ({
                                  ...prev,
                                  color_primario: p.primario,
                                  color_primario_hover: p.hover,
                                  color_secundario: p.secundario,
                                  color_fondo: p.fondo,
                                }))
                              }
                              title={p.label}
                              className="w-5 h-5 rounded-full border border-slate-300 cursor-pointer transition-transform hover:scale-110"
                              style={{ backgroundColor: p.primario }}
                            />
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {[
                          { key: 'color_primario', label: 'Primario' },
                          { key: 'color_primario_hover', label: 'Hover primario' },
                          { key: 'color_secundario', label: 'Secundario / Texto' },
                          { key: 'color_fondo', label: 'Fondo' },
                        ].map(({ key, label }) => (
                          <div key={key}>
                            <label className="block text-[11px] text-slate-500 mb-1">{label}</label>
                            <div className="flex items-center gap-1.5 border border-slate-200 rounded-lg px-2 py-1">
                              <input
                                type="color"
                                value={(form as any)[key]}
                                onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value.toUpperCase() }))}
                                className="w-6 h-6 rounded border-0 cursor-pointer bg-transparent p-0"
                              />
                              <input
                                type="text"
                                value={(form as any)[key]}
                                onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))}
                                className="w-full text-[11px] font-mono outline-none uppercase"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {modalSection === 'plan' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre del plan</label>
                        <input
                          type="text"
                          placeholder="Ej: Colegio Pro Anual"
                          value={form.plan_nombre}
                          onChange={(e) => setForm({ ...form, plan_nombre: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Estado de suscripción</label>
                        <select
                          value={form.suscripcion_activa ? 'activa' : 'suspendida'}
                          onChange={(e) => setForm({ ...form, suscripcion_activa: e.target.value === 'activa' })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        >
                          <option value="activa">Activa</option>
                          <option value="suspendida">Suspendida (bloquea acceso)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Fecha de inicio</label>
                        <input
                          type="date"
                          value={form.fecha_inicio}
                          onChange={(e) => setForm({ ...form, fecha_inicio: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Fecha de vencimiento
                        </label>
                        <input
                          type="date"
                          value={form.fecha_vencimiento}
                          onChange={(e) => setForm({ ...form, fecha_vencimiento: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                        <p className="text-[10px] text-slate-400 mt-0.5">Vacío = sin vencimiento</p>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Alerta previa (días)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={180}
                          value={form.dias_alerta_vencimiento}
                          onChange={(e) => setForm({ ...form, dias_alerta_vencimiento: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                        <p className="text-[10px] text-slate-400 mt-0.5">0 desactiva la alerta</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Límite de usuarios (vacío = ilimitado)
                        </label>
                        <input
                          type="number"
                          min={1}
                          placeholder="Ilimitado"
                          value={form.max_usuarios}
                          onChange={(e) => setForm({ ...form, max_usuarios: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Límite de revisiones / mes (vacío = ilimitado)
                        </label>
                        <input
                          type="number"
                          min={1}
                          placeholder="Ilimitado"
                          value={form.max_revisiones_mes}
                          onChange={(e) => setForm({ ...form, max_revisiones_mes: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2 border-t border-slate-100">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Contacto del cliente</label>
                        <input
                          type="text"
                          placeholder="Nombre encargado o sostenedor"
                          value={form.contacto_nombre}
                          onChange={(e) => setForm({ ...form, contacto_nombre: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Correo de contacto</label>
                        <input
                          type="email"
                          placeholder="utp@colegio.cl"
                          value={form.contacto_email}
                          onChange={(e) => setForm({ ...form, contacto_email: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Notas internas</label>
                      <textarea
                        rows={2}
                        placeholder="Acuerdos comerciales, condiciones de facturación, observaciones..."
                        value={form.notas_admin}
                        onChange={(e) => setForm({ ...form, notas_admin: e.target.value })}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                      />
                    </div>
                  </div>
                )}

                {modalSection === 'admin' && !editing && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                      Crea opcionalmente la cuenta del administrador inicial de este cliente para que pueda ingresar de inmediato a configurar sus {form.modalidad === 'escolar' ? 'establecimientos, cursos y profesores' : 'sedes, facultades, carreras y docentes'}.
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre completo</label>
                      <input
                        type="text"
                        placeholder="Ej: María José Rojas"
                        value={form.admin_nombre}
                        onChange={(e) => setForm({ ...form, admin_nombre: e.target.value })}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Correo de acceso</label>
                        <input
                          type="email"
                          placeholder={form.modalidad === 'escolar' ? 'admin@colegio.cl' : 'admin@institucion.cl'}
                          value={form.admin_email}
                          onChange={(e) => setForm({ ...form, admin_email: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">Contraseña inicial</label>
                        <input
                          type="password"
                          minLength={form.admin_email ? 6 : undefined}
                          placeholder="Mínimo 6 caracteres"
                          value={form.admin_password}
                          onChange={(e) => setForm({ ...form, admin_password: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-500"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editing ? 'Guardar cambios' : 'Crear instancia'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE CONFIRM MODAL */}
      {toDelete && (
        <div className="fixed inset-0 z-70 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-red-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4.5 h-4.5" />
                <h4 className="text-sm font-bold">Eliminar instancia</h4>
              </div>
              <button type="button" onClick={() => setToDelete(null)} className="text-white/80 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-700 leading-relaxed">
                ¿Confirmas eliminar definitivamente la instancia <strong>&ldquo;{toDelete.nombre}&rdquo;</strong> junto con sus usuarios, evaluaciones, alumnos y resultados asociados? Esta acción no se puede deshacer.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setToDelete(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDeleteConfirm()}
                  className="px-3.5 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Eliminar definitivamente</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
