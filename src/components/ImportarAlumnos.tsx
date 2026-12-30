import React, { useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  Users,
  X,
  Loader2,
  Download,
  FileSpreadsheet,
} from 'lucide-react';
import { authFetch } from '../utils/authFetch';
import { useTenant } from '../context/TenantContext';

interface ImportarAlumnosProps {
  onClose: () => void;
  onImported?: () => void;
}

interface AlumnoRow {
  rut: string;
  nombre_completo: string;
}

const normalizeHeader = (key: string) =>
  String(key || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[_\s-]+/g, ' ');

const normalizeRut = (raw: any): string => {
  let clean = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\./g, '')
    .replace(/\s+/g, '');
  if (!clean) return '';
  if (!clean.includes('-') && /^[0-9]+[0-9K]$/.test(clean) && clean.length >= 2) {
    clean = `${clean.slice(0, -1)}-${clean.slice(-1)}`;
  }
  return clean;
};

const pickValue = (row: Record<string, any>, candidates: string[]): string => {
  const entries = Object.entries(row);
  for (const candidate of candidates) {
    const match = entries.find(([k]) => normalizeHeader(k) === candidate);
    if (match && match[1] !== null && match[1] !== undefined && String(match[1]).trim() !== '') {
      return String(match[1]).trim();
    }
  }
  return '';
};

const parseWorkbookRows = (rawRows: Record<string, any>[]): AlumnoRow[] => {
  const seen = new Map<string, AlumnoRow>();

  for (const row of rawRows) {
    const rutRaw = pickValue(row, [
      'RUT',
      'RUN',
      'IDENTIFICADOR',
      'ID',
      'ID ALUMNO',
      'ID ESTUDIANTE',
      'DNI',
      'DOCUMENTO',
      'ID BANNER', // Compatibilidad transparente con planillas heredadas
    ]);
    const rut = normalizeRut(rutRaw);

    let nombreCompleto = pickValue(row, [
      'NOMBRE COMPLETO',
      'ESTUDIANTE',
      'ALUMNO',
      'NOMBRES Y APELLIDOS',
    ]);

    if (!nombreCompleto) {
      const nombres = pickValue(row, ['NOMBRES', 'NOMBRE']);
      const apellidos = pickValue(row, ['APELLIDOS', 'APELLIDO']);
      const apPaterno = pickValue(row, ['APELLIDO PATERNO', 'PRIMER APELLIDO']);
      const apMaterno = pickValue(row, ['APELLIDO MATERNO', 'SEGUNDO APELLIDO']);
      nombreCompleto = [nombres, apellidos || `${apPaterno} ${apMaterno}`.trim()]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    if (rut && nombreCompleto) {
      seen.set(rut, { rut, nombre_completo: nombreCompleto });
    }
  }

  return Array.from(seen.values());
};

export const ImportarAlumnos: React.FC<ImportarAlumnosProps> = ({ onClose, onImported }) => {
  const { instancia, terminologia } = useTenant();
  const [isImporting, setIsImporting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [fileName, setFileName] = useState<string>('');
  const [previewRows, setPreviewRows] = useState<AlumnoRow[] | null>(null);
  const [rawCount, setRawCount] = useState<number>(0);
  const [resultado, setResultado] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const labelPlural = terminologia.alumnos;
  const labelPluralLower = terminologia.alumnos.toLowerCase();
  const instName = instancia?.nombre || 'tu institución';
  const slug = instancia?.slug || 'institucion';

  const handleDescargarPlantilla = () => {
    const wb = XLSX.utils.book_new();

    const headers = [['RUT', 'NOMBRES', 'APELLIDOS']];
    const wsPlantilla = XLSX.utils.aoa_to_sheet(headers);
    wsPlantilla['!cols'] = [{ wch: 16 }, { wch: 28 }, { wch: 28 }];
    XLSX.utils.book_append_sheet(wb, wsPlantilla, 'Plantilla');

    const instrucciones = [
      ['Instrucciones de importación'],
      ['1. Completa la hoja "Plantilla" manteniendo la primera fila con los encabezados: RUT, NOMBRES, APELLIDOS.'],
      ['2. El RUT puede ingresarse con o sin puntos y guión (ejemplo: 12.345.678-9 o 123456789).'],
      ['3. También se aceptan planillas con columna única NOMBRE_COMPLETO en lugar de NOMBRES y APELLIDOS.'],
      ['4. Los registros se guardan exclusivamente en la institución activa y no se comparten con otras instituciones.'],
      [],
      ['Ejemplo de fila válida:'],
      ['RUT', 'NOMBRES', 'APELLIDOS'],
      ['12345678-5', 'María Fernanda', 'González Rojas'],
      ['20456789-K', 'Tomás Ignacio', 'Muñoz Silva'],
    ];
    const wsInstrucciones = XLSX.utils.aoa_to_sheet(instrucciones);
    wsInstrucciones['!cols'] = [{ wch: 80 }, { wch: 22 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, wsInstrucciones, 'Instrucciones');

    XLSX.writeFile(wb, `plantilla_${labelPluralLower}_${slug}.xlsx`);
  };

  const processFile = (file: File) => {
    setResultado(null);
    setPreviewRows(null);
    setFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = event.target?.result;
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName =
          workbook.SheetNames.find((n) => normalizeHeader(n) === 'PLANTILLA') ||
          workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const rawRows = XLSX.utils.sheet_to_json(worksheet, { defval: '' }) as Record<string, any>[];

        if (rawRows.length === 0) {
          setResultado({
            ok: false,
            text: 'El archivo está vacío. Descarga la plantilla Excel para ver el formato requerido.',
          });
          return;
        }

        const parsed = parseWorkbookRows(rawRows);
        if (parsed.length === 0) {
          setResultado({
            ok: false,
            text: 'No se reconocieron columnas válidas. Usa la plantilla con columnas RUT, NOMBRES y APELLIDOS (o RUT y NOMBRE_COMPLETO).',
          });
          return;
        }

        setRawCount(rawRows.length);
        setPreviewRows(parsed);
      } catch (err: any) {
        setResultado({
          ok: false,
          text: err?.message || 'No se pudo leer el archivo. Verifica que sea .xlsx, .xls o .csv.',
        });
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (!previewRows || previewRows.length === 0) return;

    setIsImporting(true);
    setResultado(null);
    setStatusMsg(`Guardando ${previewRows.length.toLocaleString('es-CL')} ${labelPluralLower} en ${instName}...`);

    try {
      const res = await authFetch('/api/alumnos/importar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alumnos: previewRows }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(json?.error || `Error del servidor (código ${res.status}).`);
      }

      setResultado({
        ok: true,
        text: json?.message || `Se importaron ${previewRows.length} ${labelPluralLower} correctamente.`,
      });
      setPreviewRows(null);
      onImported?.();
    } catch (error: any) {
      setResultado({
        ok: false,
        text: error?.message || 'Error al guardar los registros.',
      });
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-brand-secondary/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-[#DADADA] overflow-hidden">
        <div className="bg-brand-secondary text-white px-6 py-4 flex items-center justify-between border-b-2 border-brand">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-5 h-5 text-brand shrink-0" />
            <div className="min-w-0">
              <h3 className="font-bold text-base leading-tight">Importar {labelPlural}</h3>
              <p className="text-[11px] text-white/75 truncate">{instName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting}
            className="text-white/70 hover:text-white disabled:opacity-50 cursor-pointer p-1 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {!isImporting && !previewRows && !resultado && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F5F5F5] border border-[#DADADA] rounded-xl p-3.5">
                <div className="flex items-start gap-2.5 min-w-0">
                  <FileSpreadsheet className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                  <div className="text-xs text-brand-secondary/85 leading-relaxed">
                    <p className="font-semibold text-brand-secondary">Formato estándar Excel (.xlsx)</p>
                    <p>
                      Columnas <strong>RUT</strong>, <strong>NOMBRES</strong> y <strong>APELLIDOS</strong> (o{' '}
                      <strong>NOMBRE_COMPLETO</strong>).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDescargarPlantilla}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-[#EAEAEA] text-brand-secondary border border-[#DADADA] rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-brand" />
                  <span>Descargar plantilla</span>
                </button>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) processFile(file);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-brand bg-brand/10'
                    : 'border-brand/45 bg-brand/5 hover:bg-brand/10'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx, .xls, .csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <UploadCloud className="w-10 h-10 text-brand mx-auto mb-2" />
                <p className="font-bold text-brand-secondary text-sm">
                  Haz clic o arrastra tu archivo Excel aquí
                </p>
                <p className="text-[11px] text-brand-secondary/60 mt-1">
                  Archivos .xlsx, .xls o .csv · Solo se cargarán en {instName}
                </p>
              </div>
            </>
          )}

          {!isImporting && previewRows && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 bg-[#F5F5F5] border border-[#DADADA] rounded-xl px-4 py-3 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-brand-secondary truncate">{fileName}</p>
                  <p className="text-brand-secondary/70 mt-0.5 tabular-nums">
                    <strong>{previewRows.length.toLocaleString('es-CL')}</strong> {labelPluralLower} válidos listos para importar
                    {rawCount > previewRows.length
                      ? ` (${rawCount - previewRows.length} filas duplicadas o incompletas omitidas)`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewRows(null);
                    setFileName('');
                  }}
                  className="text-xs font-semibold text-brand-secondary/70 hover:text-brand cursor-pointer shrink-0"
                >
                  Cambiar archivo
                </button>
              </div>

              <div className="border border-[#DADADA] rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#F5F5F5] border-b border-[#DADADA] text-brand-secondary">
                      <th className="py-2 px-3 font-semibold w-36">RUT</th>
                      <th className="py-2 px-3 font-semibold">Nombre completo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EAEAEA]">
                    {previewRows.slice(0, 5).map((row) => (
                      <tr key={row.rut}>
                        <td className="py-2 px-3 font-mono text-brand-secondary tabular-nums">{row.rut}</td>
                        <td className="py-2 px-3 text-slate-800">{row.nombre_completo}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {previewRows.length > 5 && (
                  <p className="text-[11px] text-slate-500 px-3 py-2 bg-[#FAFAFA] border-t border-[#EAEAEA] tabular-nums">
                    Mostrando los primeros 5 de {previewRows.length.toLocaleString('es-CL')} registros.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-[#6E6A66] hover:bg-[#F5F5F5] rounded-xl cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handleConfirmImport}
                  className="px-4 py-2 bg-brand hover:bg-brand-hover text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  Importar {previewRows.length.toLocaleString('es-CL')} {labelPluralLower}
                </button>
              </div>
            </div>
          )}

          {isImporting && (
            <div className="flex flex-col items-center justify-center py-8 space-y-4">
              <Loader2 className="w-10 h-10 text-brand animate-spin" />
              <div className="text-center">
                <p className="font-bold text-brand-secondary text-base">Importando registros</p>
                <p className="text-xs text-brand-secondary/70 mt-1">{statusMsg}</p>
              </div>
            </div>
          )}

          {resultado && (
            <div className="space-y-4">
              <div
                className={`p-4 rounded-xl text-sm font-medium flex items-start gap-2.5 border ${
                  resultado.ok
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                {resultado.ok ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-rose-600" />
                )}
                <span>{resultado.text}</span>
              </div>
              <div className="flex items-center justify-end gap-2">
                {!resultado.ok && (
                  <button
                    type="button"
                    onClick={() => setResultado(null)}
                    className="px-4 py-2 bg-[#F5F5F5] hover:bg-[#EAEAEA] text-brand-secondary rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    Intentar de nuevo
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 bg-brand-secondary hover:opacity-90 text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};