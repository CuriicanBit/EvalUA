import React, { useState } from 'react';
import { Lock, Mail, Loader2, LogIn, AlertTriangle, ArrowLeft } from 'lucide-react';
import LottieRaw from 'lottie-react';
import uaAnimation from '../assets/UA_SCAN.json';
import { useTenant } from '../context/TenantContext';

const Lottie = ((LottieRaw as any)?.default ?? LottieRaw) as typeof LottieRaw;

export const Login: React.FC<{ onLoginSuccess: (user: any) => void }> = ({ onLoginSuccess }) => {
  const { instancia, terminologia, slugFromUrl, notFoundError } = useTenant();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [logoError, setLogoError] = useState(false);

  const isDefaultInstance = !instancia || instancia.es_default;
  const appName = instancia?.nombre_app || 'EvalUA';
  const instName = instancia?.nombre || 'Universidad Autónoma de Chile';
  const subtitle = instancia?.subtitulo || 'Evaluación y lectura automática.';
  const subInactive =
    instancia?.estado_suscripcion === 'suspendida' || instancia?.estado_suscripcion === 'vencida';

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
      <div className="min-h-screen flex flex-col items-center justify-center bg-brand-canvas p-4">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-lg border border-slate-200 p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Instancia no encontrada</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            No existe ninguna institución configurada con el identificador{' '}
            <span className="font-mono font-semibold text-slate-900">{slugFromUrl}</span>.
          </p>
          <a
            href="/"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ir al portal principal</span>
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-brand-canvas p-4">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-xl border border-[#DADADA] overflow-hidden">
        <div className="h-1.5 w-full bg-brand" />
        <div className="p-8">
          {/* Identidad institucional dinámica con logo + preservación de animación inicial */}
          <div className="flex items-center justify-center gap-3 mb-4 pb-4 border-b border-[#DADADA]">
            {instancia?.logo_url && !logoError ? (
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
              <p className="text-[11px] font-bold uppercase tracking-wider text-brand truncate">
                {instName}
              </p>
              <h1 className="text-2xl font-extrabold text-brand-secondary leading-tight tracking-tight truncate">
                {appName === 'EvalUA' ? (
                  <>
                    Eval<span className="text-brand">UA</span>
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
            <p className="text-brand-secondary/75 text-xs mt-1 font-medium tracking-wide">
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
                  El acceso para usuarios de esta institución está pausado. Solo el administrador general puede ingresar.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="bg-brand/10 border border-brand/30 text-brand p-3 rounded-lg text-sm mb-4 text-center font-semibold">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-brand-secondary mb-1">
                Correo Institucional
              </label>
              <div className="relative">
                <Mail className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-brand-secondary/45" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-3 py-2.5 bg-white border border-[#DADADA] rounded-lg text-brand-secondary placeholder:text-brand-secondary/40 focus:ring-2 focus:ring-brand/20 focus:border-brand outline-none transition-colors"
                  placeholder={terminologia.correoEjemplo}
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-semibold text-brand-secondary mb-1">
                Contraseña
              </label>
              <div className="relative">
                <Lock className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-brand-secondary/45" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-3 py-2.5 bg-white border border-[#DADADA] rounded-lg text-brand-secondary placeholder:text-brand-secondary/40 focus:ring-2 focus:ring-brand/20 focus:border-brand outline-none transition-colors"
                  placeholder="••••••••"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="w-full bg-brand hover:bg-brand-hover text-white font-bold py-2.5 rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50 mt-4 cursor-pointer shadow-sm"
            >
              {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <LogIn className="w-5 h-5" />}
              {isLoading ? 'Ingresando...' : 'Iniciar Sesión'}
            </button>
          </form>

          {isDefaultInstance ? (
            <div className="mt-6 pt-4 border-t border-[#DADADA] text-xs text-brand-secondary/75 space-y-1 bg-[#F5F5F5] rounded-xl p-3">
              <p className="font-semibold text-brand-secondary">Acceso institucional (Base de Datos)</p>
              <p>
                Administrador inicial:{' '}
                <span className="font-mono text-brand-secondary">admin@uautonoma.cl</span> /{' '}
                <span className="font-mono text-brand-secondary">Admin123!</span>
              </p>
              <p className="text-[11px] text-brand-secondary/60">
                Desde Administración &rarr; Usuarios y Roles podrás gestionar docentes, jefes de carrera, decanos e instancias.
              </p>
            </div>
          ) : (
            <div className="mt-6 pt-4 border-t border-[#DADADA] text-[11px] text-brand-secondary/65 text-center">
              Modalidad: <span className="font-semibold text-brand-secondary">{terminologia.modalidadLabel}</span>
            </div>
          )}
        </div>
      </div>

      <footer className="mt-6 max-w-md w-full text-center text-[11px] text-brand-secondary/55 leading-relaxed">
        <p className="inline-flex items-center justify-center gap-2">
          <span className="font-semibold text-brand-secondary/75">{appName}</span>
          <span className="text-brand-secondary/30">·</span>
          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/70 border border-[#DADADA]/80 text-brand-secondary/65">
            v1.0.0
          </span>
        </p>
        <p className="mt-1">
          {isDefaultInstance
            ? 'Desarrollado por Departamento TIC, Sede Talca · Universidad Autónoma de Chile'
            : `${instName} · Evaluación y lectura automática`}
        </p>
      </footer>
    </div>
  );
};