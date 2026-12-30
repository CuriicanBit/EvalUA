import React, { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, LogOut } from 'lucide-react';
import { TeacherDashboard } from './components/TeacherDashboard';
import { Login } from './components/Login';
import { authFetch, getAuthToken, setActiveInstanceOverride } from './utils/authFetch';
import { useTenant } from './context/TenantContext';
import type { InstanciaPublica } from './types';

export interface UsuarioSesion {
  id: string;
  rut?: string | null;
  nombre: string;
  email: string;
  rol: 'admin' | 'decano' | 'jefe_carrera' | 'director' | 'docente';
  facultad_id?: string | null;
  carrera_id?: string | null;
  facultad_nombre?: string | null;
  carrera_nombre?: string | null;
  es_super_admin?: boolean;
  instancia_id?: string | null;
  home_instancia_id?: string | null;
  instancia?: InstanciaPublica | null;
}

export default function App() {
  const [usuario, setUsuario] = useState<UsuarioSesion | null>(null);
  const [cargando, setCargando] = useState(true);
  const [subscriptionBlocked, setSubscriptionBlocked] = useState<string | null>(null);
  const { setInstancia, refreshInstancia, isLoadingBrand, instancia } = useTenant();

  const handleLogout = useCallback(() => {
    localStorage.removeItem('omr_token');
    localStorage.removeItem('omr_user');
    localStorage.removeItem('pruebasDB_cache');
    setActiveInstanceOverride(null);
    setSubscriptionBlocked(null);
    setUsuario(null);
    void refreshInstancia();
  }, [refreshInstancia]);

  useEffect(() => {
    const onUnauthorized = () => {
      handleLogout();
    };
    window.addEventListener('omr:unauthorized', onUnauthorized);
    return () => window.removeEventListener('omr:unauthorized', onUnauthorized);
  }, [handleLogout]);

  useEffect(() => {
    let active = true;

    const verificarSesion = async () => {
      const token = getAuthToken();
      const userGuardado = localStorage.getItem('omr_user');

      if (!token) {
        localStorage.removeItem('omr_user');
        setActiveInstanceOverride(null);
        if (active) setCargando(false);
        return;
      }

      if (userGuardado) {
        try {
          const parsed: UsuarioSesion = JSON.parse(userGuardado);
          setUsuario(parsed);
          if (parsed.instancia) {
            setInstancia(parsed.instancia);
          }
        } catch {
          localStorage.removeItem('omr_user');
        }
      }

      try {
        const res = await authFetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          if (data?.usuario && active) {
            setUsuario(data.usuario);
            localStorage.setItem('omr_user', JSON.stringify(data.usuario));
            if (data.usuario.instancia) {
              setInstancia(data.usuario.instancia);
            }
            const est = data.usuario.instancia?.estado_suscripcion;
            if (!data.usuario.es_super_admin && (est === 'suspendida' || est === 'vencida')) {
              setSubscriptionBlocked(
                est === 'suspendida'
                  ? 'La suscripción de esta institución se encuentra suspendida.'
                  : 'La suscripción de esta institución ha vencido.'
              );
            } else {
              setSubscriptionBlocked(null);
            }
          }
        } else if (res.status === 401) {
          if (active) handleLogout();
        } else if (res.status === 403) {
          const err = await res.json().catch(() => ({}));
          if (err?.code === 'SUBSCRIPTION_INACTIVE' && active) {
            setSubscriptionBlocked(err.error || 'La suscripción de esta instancia no está activa.');
          }
        }
      } catch {
        // Mantener sesión local si el servidor está reiniciando brevemente
      } finally {
        if (active) setCargando(false);
      }
    };

    void verificarSesion();
    return () => {
      active = false;
    };
  }, [handleLogout, setInstancia]);

  const handleLoginSuccess = (user: UsuarioSesion) => {
    localStorage.removeItem('pruebasDB_cache');
    setSubscriptionBlocked(null);
    if (user.instancia) {
      setInstancia(user.instancia);
      if (user.es_super_admin && user.instancia.id) {
        setActiveInstanceOverride(user.instancia.id);
      } else {
        setActiveInstanceOverride(null);
      }
    }
    setUsuario(user);
  };

  if (cargando || (isLoadingBrand && !instancia && !usuario)) {
    return (
      <div className="min-h-screen bg-brand-canvas flex flex-col items-center justify-center gap-3">
        <div className="w-9 h-9 border-4 border-brand border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!usuario) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  if (subscriptionBlocked && !usuario.es_super_admin) {
    return (
      <div className="min-h-screen bg-brand-canvas flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="h-1.5 w-full bg-brand" />
          <div className="p-7 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Acceso pausado temporalmente</h1>
              <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{subscriptionBlocked}</p>
              <p className="text-xs text-slate-500 mt-2">
                Contacta al administrador de tu institución o al soporte del servicio para renovar el acceso.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      <TeacherDashboard usuario={usuario} onLogout={handleLogout} />
    </div>
  );
}