import React, { useMemo, useState } from 'react';
import { X, Layers, Plus, Trash2, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { authFetch } from '../utils/authFetch';

interface NivelEscolar {
  id: string;
  nombre: string;
  corto: string;
  codigoBase: string;
  grupo: 'Parvularia' | 'Básica' | 'Media';
}

const NIVELES_CHILE: NivelEscolar[] = [
  { id: 'pk', nombre: 'Pre-Kínder', corto: 'Pre-Kínder', codigoBase: 'PK', grupo: 'Parvularia' },
  { id: 'k', nombre: 'Kínder', corto: 'Kínder', codigoBase: 'K', grupo: 'Parvularia' },
  { id: '1b', nombre: '1° Básico', corto: '1°', codigoBase: '1B', grupo: 'Básica' },
  { id: '2b', nombre: '2° Básico', corto: '2°', codigoBase: '2B', grupo: 'Básica' },
  { id: '3b', nombre: '3° Básico', corto: '3°', codigoBase: '3B', grupo: 'Básica' },
  { id: '4b', nombre: '4° Básico', corto: '4°', codigoBase: '4B', grupo: 'Básica' },
  { id: '5b', nombre: '5° Básico', corto: '5°', codigoBase: '5B', grupo: 'Básica' },
  { id: '6b', nombre: '6° Básico', corto: '6°', codigoBase: '6B', grupo: 'Básica' },
  { id: '7b', nombre: '7° Básico', corto: '7°', codigoBase: '7B', grupo: 'Básica' },
  { id: '8b', nombre: '8° Básico', corto: '8°', codigoBase: '8B', grupo: 'Básica' },
  { id: '1m', nombre: '1° Medio', corto: '1°', codigoBase: '1M', grupo: 'Media' },
  { id: '2m', nombre: '2° Medio', corto: '2°', codigoBase: '2M', grupo: 'Media' },
  { id: '3m', nombre: '3° Medio', corto: '3°', codigoBase: '3M', grupo: 'Media' },
  { id: '4m', nombre: '4° Medio', corto: '4°', codigoBase: '4M', grupo: 'Media' },
];

const LETRAS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];

interface RangoConfig {
  uid: string;
  facultad_id: string;
  desdeIdx: number;
  hastaIdx: number;
  cantidad: number;
}

interface GenerarCursosModalProps {
  isOpen: boolean;
  onClose: () => void;
  facultades: any[];
  existingCarreras: any[];
  onGenerated: (nuevosCursos: any[], creados: number, omitidos: number) => void;
}

function guessFacultadId(facultades: any[], keywords: string[]): string {
  for (const f of facultades) {
    const lower = String(f.nombre || '').toLowerCase();
    if (keywords.some((kw) => lower.includes(kw))) {
      return String(f.id);
    }
  }
  return facultades[0] ? String(facultades[0].id) : '';
}

export const GenerarCursosModal: React.FC<GenerarCursosModalProps> = ({
  isOpen,
  onClose,
  facultades,
  existingCarreras,
  onGenerated,
}) => {
  const [rangos, setRangos] = useState<RangoConfig[]>(() => [
    {
      uid: `r-${Date.now()}`,
      facultad_id: guessFacultadId(facultades, ['básic', 'basic', '1° a 8', 'primar']),
      desdeIdx: 2, // 1° Básico
      hastaIdx: 9, // 8° Básico
      cantidad: 3,
    },
  ]);
  const [formatoNombre, setFormatoNombre] = useState<'completo' | 'corto'>('completo');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const existingNamesSet = useMemo(
    () => new Set(existingCarreras.map((c) => String(c.nombre || '').trim().toLowerCase())),
    [existingCarreras]
  );

  const previewItems = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      nombre: string;
      codigo: string;
      facultad_id: string;
      facultad_nombre: string;
      grupo: string;
      duplicado: boolean;
    }> = [];

    for (const r of rangos) {
      const start = Math.min(r.desdeIdx, r.hastaIdx);
      const end = Math.max(r.desdeIdx, r.hastaIdx);
      const count = Math.max(1, Math.min(LETRAS.length, Number(r.cantidad) || 1));
      const facObj = facultades.find((f) => String(f.id) === String(r.facultad_id));
      const facNombre = facObj?.nombre || '';

      for (let i = start; i <= end; i++) {
        const nivel = NIVELES_CHILE[i];
        if (!nivel) continue;
        for (let k = 0; k < count; k++) {
          const letra = LETRAS[k];
          const nombre =
            formatoNombre === 'corto' && nivel.grupo !== 'Parvularia'
              ? `${nivel.corto} ${letra}`
              : `${nivel.nombre} ${letra}`;
          const key = nombre.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          list.push({
            nombre,
            codigo: `${nivel.codigoBase}-${letra}`,
            facultad_id: r.facultad_id,
            facultad_nombre: facNombre,
            grupo: nivel.grupo,
            duplicado: existingNamesSet.has(key),
          });
        }
      }
    }
    return list;
  }, [rangos, formatoNombre, facultades, existingNamesSet]);

  const nuevosCount = useMemo(() => previewItems.filter((i) => !i.duplicado).length, [previewItems]);
  const duplicadosCount = previewItems.length - nuevosCount;

  if (!isOpen) return null;

  const updateRango = (uid: string, patch: Partial<RangoConfig>) => {
    setRangos((prev) =>
      prev.map((r) => {
        if (r.uid !== uid) return r;
        const next = { ...r, ...patch };
        if (patch.desdeIdx !== undefined && next.hastaIdx < next.desdeIdx) {
          next.hastaIdx = next.desdeIdx;
        }
        if (patch.hastaIdx !== undefined && next.hastaIdx < next.desdeIdx) {
          next.desdeIdx = next.hastaIdx;
        }
        return next;
      })
    );
  };

  const addRango = (desdeIdx = 10, hastaIdx = 13, cantidad = 2, keywords: string[] = ['media', '1° a 4']) => {
    setRangos((prev) => [
      ...prev,
      {
        uid: `r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        facultad_id: guessFacultadId(facultades, keywords),
        desdeIdx,
        hastaIdx,
        cantidad,
      },
    ]);
  };

  const removeRango = (uid: string) => {
    setRangos((prev) => (prev.length > 1 ? prev.filter((r) => r.uid !== uid) : prev));
  };

  const applyPresetFullSchool = () => {
    setRangos([
      {
        uid: `r-pk-${Date.now()}`,
        facultad_id: guessFacultadId(facultades, ['parvul', 'menor', 'kinder', 'kínder', 'pre']),
        desdeIdx: 0,
        hastaIdx: 1,
        cantidad: 2,
      },
      {
        uid: `r-bas-${Date.now() + 1}`,
        facultad_id: guessFacultadId(facultades, ['básic', 'basic', '1° a 8']),
        desdeIdx: 2,
        hastaIdx: 9,
        cantidad: 3,
      },
      {
        uid: `r-med-${Date.now() + 2}`,
        facultad_id: guessFacultadId(facultades, ['media', '1° a 4']),
        desdeIdx: 10,
        hastaIdx: 13,
        cantidad: 4,
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || nuevosCount === 0) return;

    const sinCiclo = rangos.some((r) => !r.facultad_id);
    if (facultades.length > 0 && sinCiclo) {
      setErrorMsg('Selecciona un Ciclo / Nivel para cada rango antes de generar los cursos.');
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const payload = previewItems
        .filter((i) => !i.duplicado)
        .map((i) => ({
          nombre: i.nombre,
          codigo: i.codigo,
          facultad_id: i.facultad_id || null,
        }));

      const res = await authFetch('/api/carreras/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cursos: payload }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Error ${res.status} al generar cursos.`);
      }

      onGenerated(Array.isArray(data.cursos) ? data.cursos : [], Number(data.creados) || 0, Number(data.omitidos) || duplicadosCount);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudieron generar los cursos.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-brand-secondary/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] shadow-2xl border border-[#DADADA] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 bg-brand-secondary text-white flex items-center justify-between border-b-2 border-brand shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base leading-tight">Generar Cursos por Rango</h3>
              <p className="text-xs text-white/75 truncate">
                Crea múltiples cursos correlativos por letra (A, B, C...) en un solo paso
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/70 hover:text-white p-1.5 rounded-lg cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {facultades.length === 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p>
                Aún no tienes <strong>Ciclos / Niveles</strong> creados. Puedes generar los cursos igual o crear primero los niveles (por ejemplo: Parvularia, Básica y Media) para dejarlos ordenados desde el inicio.
              </p>
            </div>
          )}

          {/* Barra superior de acciones rápidas */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#EAEAEA]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={applyPresetFullSchool}
                className="px-3 py-1.5 text-xs font-semibold text-brand bg-brand/10 hover:bg-brand/15 border border-brand/25 rounded-lg transition-colors cursor-pointer"
              >
                Cargar ejemplo completo (PK–4°M)
              </button>
              <button
                type="button"
                onClick={() => addRango(10, 13, 3, ['media', '1° a 4'])}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-brand-secondary bg-[#F5F5F5] hover:bg-[#EAEAEA] border border-[#DADADA] rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar otro rango</span>
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 font-medium">Formato:</span>
              <select
                value={formatoNombre}
                onChange={(e) => setFormatoNombre(e.target.value as 'completo' | 'corto')}
                className="px-2.5 py-1.5 text-xs font-semibold bg-[#F5F5F5] border border-[#DADADA] rounded-lg text-brand-secondary outline-none focus:border-brand"
              >
                <option value="completo">1° Básico A, 1° Medio A</option>
                <option value="corto">1° A (corto)</option>
              </select>
            </div>
          </div>

          {/* Lista de rangos */}
          <div className="space-y-3">
            {rangos.map((r, index) => {
              const count = Math.max(1, Math.min(LETRAS.length, Number(r.cantidad) || 1));
              const letrasLabel = count === 1 ? 'A' : `A – ${LETRAS[count - 1]}`;
              return (
                <div
                  key={r.uid}
                  className="p-4 bg-[#F5F5F5] border border-[#DADADA] rounded-xl space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-brand-secondary/70">
                      Rango {index + 1} · Letras {letrasLabel}
                    </span>
                    {rangos.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeRango(r.uid)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Quitar</span>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-4">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Ciclo / Nivel {facultades.length > 0 ? '*' : ''}
                      </label>
                      <select
                        value={r.facultad_id}
                        onChange={(e) => updateRango(r.uid, { facultad_id: e.target.value })}
                        required={facultades.length > 0}
                        className="w-full px-3 py-2 text-xs bg-white border border-[#DADADA] rounded-lg text-brand-secondary outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                      >
                        <option value="">-- Seleccionar --</option>
                        {facultades.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.nombre}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Desde</label>
                      <select
                        value={r.desdeIdx}
                        onChange={(e) => updateRango(r.uid, { desdeIdx: Number(e.target.value) })}
                        className="w-full px-3 py-2 text-xs bg-white border border-[#DADADA] rounded-lg text-brand-secondary outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                      >
                        {NIVELES_CHILE.map((n, idx) => (
                          <option key={n.id} value={idx}>
                            {n.nombre}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Hasta</label>
                      <select
                        value={r.hastaIdx}
                        onChange={(e) => updateRango(r.uid, { hastaIdx: Number(e.target.value) })}
                        className="w-full px-3 py-2 text-xs bg-white border border-[#DADADA] rounded-lg text-brand-secondary outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                      >
                        {NIVELES_CHILE.map((n, idx) => (
                          <option key={n.id} value={idx} disabled={idx < r.desdeIdx}>
                            {n.nombre}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">Por nivel</label>
                      <input
                        type="number"
                        min={1}
                        max={LETRAS.length}
                        value={r.cantidad}
                        onChange={(e) =>
                          updateRango(r.uid, {
                            cantidad: Math.max(1, Math.min(LETRAS.length, Number.parseInt(e.target.value, 10) || 1)),
                          })
                        }
                        className="w-full px-3 py-2 text-xs bg-white border border-[#DADADA] rounded-lg text-brand-secondary font-bold text-center outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Vista previa */}
          <div className="border border-[#DADADA] rounded-xl overflow-hidden bg-white">
            <div className="px-4 py-2.5 bg-[#F5F5F5] border-b border-[#DADADA] flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-brand-secondary">
                Vista previa ({nuevosCount} {nuevosCount === 1 ? 'nuevo' : 'nuevos'})
              </span>
              {duplicadosCount > 0 && (
                <span className="text-[11px] font-semibold text-amber-700">
                  {duplicadosCount} ya {duplicadosCount === 1 ? 'existe' : 'existen'} (se omitirán)
                </span>
              )}
            </div>
            <div className="p-3.5 max-h-48 overflow-y-auto">
              {previewItems.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">Ajusta un rango para ver los cursos.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {previewItems.map((item) => (
                    <span
                      key={item.nombre}
                      title={item.duplicado ? 'Ya existe en esta institución' : `${item.facultad_nombre || 'Sin nivel'} · Código ${item.codigo}`}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                        item.duplicado
                          ? 'bg-slate-100 text-slate-400 border-slate-200 line-through'
                          : 'bg-brand/5 text-brand-secondary border-brand/25'
                      }`}
                    >
                      {!item.duplicado && <CheckCircle2 className="w-3 h-3 text-brand" />}
                      <span>{item.nombre}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="pt-3 border-t border-[#EAEAEA] flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-brand-secondary/75 hover:bg-[#F5F5F5] rounded-xl transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting || nuevosCount === 0}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand hover:bg-brand-hover text-white text-xs font-bold rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Generando...</span>
                </>
              ) : (
                <span>
                  Generar {nuevosCount} {nuevosCount === 1 ? 'curso' : 'cursos'}
                </span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
