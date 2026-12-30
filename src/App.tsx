import React, { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, LogOut } from 'lucide-react';
import { TeacherDashboard } from './components/TeacherDashboard';
import { SuperAdminConsole } from './components/SuperAdminConsole';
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
  const [insideInstanceFromGlobal, setInsideInstanceFromGlobal] = useState(false);
  const { setInstancia, refreshInstancia, isLoadingBrand, instancia, slugFromUrl, isGlobalMode } = useTenant();

  const handleLogout = useCallback(() => {
    localStorage.removeItem('omr_token');
    localStorage.removeItem('omr_user');
    localStorage.removeItem('pruebasDB_cache');
    setActiveInstanceOverride(null);
    setSubscriptionBlocked(null);
    setInsideInstanceFromGlobal(false);
    setUsuario(null);
    void refreshInstancia(slugFromUrl);
  }, [refreshInstancia, slugFromUrl]);

  useEffect(() => {
    const onUnauthorized = () => {
      handleLogout();
    };
    window.addEventListener('omr:unauthorized', onUnauthorized);
    return () => window.removeEventListener('omr:unauthorized', onUnauthorized);
  }, [handleLogout]);

  useEffect(() => {
    // Esperar a conocer la instancia de la URL si hay un slug
    if (slugFromUrl && isLoadingBrand) return;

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

      let parsedUser: UsuarioSesion | null = null;
      if (userGuardado) {
        try {
          parsedUser = JSON.parse(userGuardado);
        } catch {
          localStorage.removeItem('omr_user');
        }
      }

      // En raíz global (/), solo mantener sesión de Super Administrador
      if (isGlobalMode && parsedUser && !parsedUser.es_super_admin) {
        if (active) {
          handleLogout();
          setCargando(false);
        }
        return;
      }

      // En enlace directo (/<slug>), si el usuario normal pertenece a otra instancia, cerrar sesión para mostrar login de esta instancia
      if (slugFromUrl && instancia && parsedUser && !parsedUser.es_super_admin) {
        const userInstSlug = parsedUser.instancia?.slug?.toLowerCase();
        const userInstId = parsedUser.home_instancia_id || parsedUser.instancia_id;
        const sameInst = userInstSlug === slugFromUrl || (userInstId && String(userInstId) === String(instancia.id));
        if (!sameInst) {
          if (active) {
            handleLogout();
            setCargando(false);
          }
          return;
        }
      }

      // Si es super admin navegando directamente a /<slug>, enfocar esa instancia
      if (slugFromUrl && instancia && parsedUser?.es_super_admin) {
        setActiveInstanceOverride(instancia.id);
      }

      if (parsedUser && active) {
        setUsuario(parsedUser);
        if (!slugFromUrl && !isGlobalMode && parsedUser.instancia) {
          setInstancia(parsedUser.instancia);
        }
      }

      try {
        const res = await authFetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          if (data?.usuario && active) {
            const u: UsuarioSesion = data.usuario;

            if (isGlobalMode && !u.es_super_admin) {
              handleLogout();
              return;
            }
            if (slugFromUrl && instancia && !u.es_super_admin) {
              const userHomeId = u.home_instancia_id || u.instancia_id;
              if (userHomeId && String(userHomeId) !== String(instancia.id)) {
                handleLogout();
                return;
              }
            }

            setUsuario(u);
            localStorage.setItem('omr_user', JSON.stringify(u));

            if (slugFromUrl && instancia) {
              setInstancia(instancia);
            } else if (!isGlobalMode && u.instancia) {
              setInstancia(u.instancia);
            }

            const targetInst = slugFromUrl && instancia ? instancia : u.instancia;
            const est = targetInst?.estado_suscripcion;
            if (!u.es_super_admin && (est === 'suspendida' || est === 'vencida')) {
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
  }, [handleLogout, setInstancia, slugFromUrl, isGlobalMode, isLoadingBrand, instancia?.id]);

  const handleLoginSuccess = (user: UsuarioSesion) => {
    localStorage.removeItem('pruebasDB_cache');
    setSubscriptionBlocked(null);
    if (isGlobalMode && user.es_super_admin) {
      setActiveInstanceOverride(null);
      setInstancia(null);
      setInsideInstanceFromGlobal(false);
      setUsuario(user);
      return;
    }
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

  const handleEnterFromGlobal = (target: InstanciaPublica) => {
    setActiveInstanceOverride(target.id);
    setInstancia(target);
    setInsideInstanceFromGlobal(true);
  };

  const handleBackToGlobal = () => {
    setActiveInstanceOverride(null);
    setInstancia(null);
    setInsideInstanceFromGlobal(false);
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
  };

  if (cargando || (slugFromUrl && isLoadingBrand)) {
    return (
      <div className="min-h-screen bg-slate-100 flex flex-col items-center justify-center gap-3">
        <div className="w-9 h-9 border-4 border-slate-900 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!usuario) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  // Raíz global (/): Super Admin aterriza directamente en la Consola Global de Instancias
  if (isGlobalMode && usuario.es_super_admin && !insideInstanceFromGlobal) {
    return (
      <SuperAdminConsole
        mode="page"
        onLogout={handleLogout}
        onEnterInstance={handleEnterFromGlobal}
      />
    );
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
      <TeacherDashboard
        usuario={usuario}
        onLogout={handleLogout}
        onBackToGlobal={usuario.es_super_admin && isGlobalMode ? handleBackToGlobal : undefined}
      />
    </div>
  );
}