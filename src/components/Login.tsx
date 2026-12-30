import React, { useEffect, useState } from 'react';
import { Lock, Mail, Loader2, LogIn, AlertTriangle, ArrowLeft, Layers } from 'lucide-react';
import LottieRaw from 'lottie-react';
import uaAnimation from '../assets/UA_SCAN.json';
import { useTenant } from '../context/TenantContext';

const Lottie = ((LottieRaw as any)?.default ?? LottieRaw) as typeof LottieRaw;

export const Login: React.FC<{ onLoginSuccess: (user: any) => void }> = ({ onLoginSuccess }) => {
  const { instancia, terminologia, slugFromUrl, isGlobalMode, notFoundError } = useTenant();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [instancia?.logo_url, slugFromUrl]);

  const appName = isGlobalMode ? 'EvalUA' : instancia?.nombre_app || 'EvalUA';
  const instName = isGlobalMode ? 'Administración Global' : instancia?.nombre || 'Institución';
  const subtitle = isGlobalMode
    ? 'Consola de instancias, modalidad educativa y suscripciones.'
    : instancia?.subtitulo || 'Evaluación y lectura automática.';
  const isDefaultInstance = !isGlobalMode && Boolean(instancia?.es_default);
  const subInactive =
    !isGlobalMode &&
    (instancia?.estado_suscripcion === 'suspendida' || instancia?.estado_suscripcion === 'vencida');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          instancia_slug: slugFromUrl || undefined,
          modo_global: isGlobalMode || undefined,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Error al iniciar sesión');
      }

      localStorage.setItem('omr_token', data.token);
      localStorage.setItem('omr_user', JSON.stringify(data.usuario));

      onLoginSuccess(data.usuario);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  if (slugFromUrl && notFoundError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-100 p-4">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-lg border border-slate-200 p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Instancia no encontrada</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            No existe ninguna institución configurada con el enlace{' '}
            <span className="font-mono font-semibold text-slate-900">/{slugFromUrl}</span>.
          </p>
          <a
            href="/"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ir a Administración Global</span>
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className={`min-h-screen flex flex-col items-center justify-center p-4 ${isGlobalMode ? 'bg-slate-100' : 'bg-brand-canvas'}`}>
      <div className={`max-w-md w-full bg-white rounded-2xl shadow-xl border overflow-hidden ${isGlobalMode ? 'border-slate-200' : 'border-[#DADADA]'}`}>
        <div className={`h-1.5 w-full ${isGlobalMode ? 'bg-slate-900' : 'bg-brand'}`} />
        <div className="p-8">
          {/* Identidad dinámica: Panel Global neutro en / o identidad exclusiva de la instancia en /<slug> */}
          <div className={`flex items-center justify-center gap-3 mb-4 pb-4 border-b ${isGlobalMode ? 'border-slate-200' : 'border-[#DADADA]'}`}>
            {isGlobalMode ? (
              <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow-xs shrink-0">
                <Layers className="w-5 h-5" />
              </div>
            ) : instancia?.logo_url && !logoError ? (
              <img
                src={instancia.logo_url}
                alt={`Logo ${instName}`}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-11 h-11 rounded-xl object-cover border border-[#DADADA] shadow-xs shrink-0 bg-white"
              />
            ) : (
              <div className="w-11 h-11 rounded-xl bg-brand text-white flex items-center justify-center font-extrabold text-sm shadow-xs shrink-0">
                {appName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="text-left min-w-0">
              <p className={`text-[11px] font-bold uppercase tracking-wider truncate ${isGlobalMode ? 'text-slate-500' : 'text-brand'}`}>
                {instName}
              </p>
              <h1 className={`text-2xl font-extrabold leading-tight tracking-tight truncate ${isGlobalMode ? 'text-slate-900' : 'text-brand-secondary'}`}>
                {appName === 'EvalUA' ? (
                  <>
                    Eval<span className={isGlobalMode ? 'text-slate-600' : 'text-brand'}>UA</span>
                  </>
                ) : (
                  appName
                )}
              </h1>
            </div>
          </div>

          <div className="text-center mb-5">
            {/* Animación inicial Lottie preservada */}
            <div className="w-36 h-36 mx-auto">
              <Lottie animationData={uaAnimation} loop={true} />
            </div>
            <p className={`text-xs mt-1 font-medium tracking-wide ${isGlobalMode ? 'text-slate-500' : 'text-brand-secondary/75'}`}>
              {subtitle}
            </p>
          </div>

          {subInactive && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded-lg text-xs mb-4 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">
                  {instancia?.estado_suscripcion === 'suspendida'
                    ? 'Suscripción suspendida'
                    : 'Suscripción vencida'}
                </p>
                <p className="mt-0.5 text-amber-800">
                  El acceso para usuarios de esta institución está pausado. Solo el superadministrador puede ingresar.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className={`p-3 rounded-lg text-sm mb-4 text-center font-semibold border ${isGlobalMode ? 'bg-red-50 border-red-200 text-red-700' : 'bg-brand/10 border-brand/30 text-brand'}`}>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className={`block text-sm font-semibold mb-1 ${isGlobalMode ? 'text-slate-800' : 'text-brand-secondary'}`}>
                {isGlobalMode ? 'Correo Super Administrador' : 'Correo Institucional'}
              </label>
              <div className="relative">
                <Mail className={`w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 ${isGlobalMode ? 'text-slate-400' : 'text-brand-secondary/45'}`} />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={`w-full pl-10 pr-3 py-2.5 bg-white border rounded-lg outline-none transition-colors ${
                    isGlobalMode
                      ? 'border-slate-300 text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900'
                      : 'border-[#DADADA] text-brand-secondary placeholder:text-brand-secondary/40 focus:ring-2 focus:ring-brand/20 focus:border-brand'
                  }`}
                  placeholder={isGlobalMode ? 'admin@plataforma.cl' : terminologia.correoEjemplo}
                  required
                />
              </div>
            </div>

            <div>
              <label className={`block text-sm font-semibold mb-1 ${isGlobalMode ? 'text-slate-800' : 'text-brand-secondary'}`}>
                Contraseña
              </label>
              <div className="relative">
                <Lock className={`w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 ${isGlobalMode ? 'text-slate-400' : 'text-brand-secondary/45'}`} />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`w-full pl-10 pr-3 py-2.5 bg-white border rounded-lg outline-none transition-colors ${
                    isGlobalMode
                      ? 'border-slate-300 text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900'
                      : 'border-[#DADADA] text-brand-secondary placeholder:text-brand-secondary/40 focus:ring-2 focus:ring-brand/20 focus:border-brand'
                  }`}
                  placeholder="••••••••"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className={`w-full text-white font-bold py-2.5 rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50 mt-4 cursor-pointer shadow-sm ${
                isGlobalMode
                  ? 'bg-slate-900 hover:bg-slate-800'
                  : 'bg-brand hover:bg-brand-hover'
              }`}
            >
              {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <LogIn className="w-5 h-5" />}
              {isLoading ? 'Ingresando...' : isGlobalMode ? 'Ingresar al Panel Global' : 'Iniciar Sesión'}
            </button>
          </form>

          {isGlobalMode ? (
            <div className="mt-6 pt-4 border-t border-slate-200 text-[11px] text-slate-600 space-y-1.5 bg-slate-50 rounded-xl p-3">
              <p className="font-semibold text-slate-800">Acceso exclusivo de Administración Global</p>
              <p className="leading-relaxed">
                Si eres usuario de una institución o colegio, ingresa desde tu enlace directo (por ejemplo{' '}
                <span className="font-mono text-slate-900">/uautonoma</span> o{' '}
                <span className="font-mono text-slate-900">/jimcentral</span>).
              </p>
            </div>
          ) : (
            <div className="mt-6 pt-4 border-t border-[#DADADA] text-[11px] text-brand-secondary/65 flex items-center justify-between gap-2">
              <span>
                Modalidad: <span className="font-semibold text-brand-secondary">{terminologia.modalidadLabel}</span>
              </span>
              <span className="font-mono text-[10px] text-brand-secondary/55">/{slugFromUrl}</span>
            </div>
          )}
        </div>
      </div>

      <footer className={`mt-6 max-w-md w-full text-center text-[11px] leading-relaxed ${isGlobalMode ? 'text-slate-500' : 'text-brand-secondary/55'}`}>
        <p className="inline-flex items-center justify-center gap-2">
          <span className={`font-semibold ${isGlobalMode ? 'text-slate-700' : 'text-brand-secondary/75'}`}>{appName}</span>
          <span className="opacity-40">·</span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/70 border border-slate-200">
            v1.0.0
          </span>
        </p>
        <p className="mt-1">
          {isGlobalMode
            ? 'Plataforma multi-instancia · EvalUA'
            : isDefaultInstance
              ? 'Desarrollado por Departamento TIC, Sede Talca · Universidad Autónoma de Chile'
              : `${instName} · Evaluación y lectura automática`}
        </p>
      </footer>
    </div>
  );
};