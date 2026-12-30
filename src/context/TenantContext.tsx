import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { InstanciaPublica } from '../types';
import { getTerminologia, type Terminologia } from '../utils/terminology';

interface TenantContextValue {
  instancia: InstanciaPublica | null;
  setInstancia: (inst: InstanciaPublica | null) => void;
  terminologia: Terminologia;
  slugFromUrl: string | null;
  isGlobalMode: boolean;
  isLoadingBrand: boolean;
  notFoundError: boolean;
  applyBrandTheme: (inst: Partial<InstanciaPublica> | null) => void;
  refreshInstancia: (slugOverride?: string | null) => Promise<void>;
}

const GLOBAL_PLATFORM_THEME = {
  color_primario: '#0F172A',
  color_primario_hover: '#1E293B',
  color_secundario: '#0F172A',
  color_fondo: '#F1F5F9',
  nombre_app: 'EvalUA',
  subtitulo: 'Administración Global de Instancias',
};

const RESERVED_ROOT_SEGMENTS = new Set([
  'api',
  'assets',
  'public',
  'static',
  'node_modules',
  'favicon.ico',
  'robots.txt',
  'sitemap.xml',
  'manifest.json',
  'index.html',
  'admin',
  'global',
  'instancia',
  'instancias',
]);

const TenantContext = createContext<TenantContextValue | null>(null);

export function extractSlugFromLocation(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('instancia')?.trim().toLowerCase();
    if (fromQuery) return fromQuery;

    const legacyMatch = window.location.pathname.match(/^\/instancia\/([a-z0-9-]+)\/?$/i);
    if (legacyMatch && legacyMatch[1]) return legacyMatch[1].toLowerCase();

    const cleanPath = window.location.pathname.replace(/\/+$/, '');
    const directMatch = cleanPath.match(/^\/([a-z0-9][a-z0-9_-]*)$/i);
    if (directMatch && directMatch[1]) {
      const candidate = directMatch[1].toLowerCase();
      if (!RESERVED_ROOT_SEGMENTS.has(candidate) && !candidate.includes('.')) {
        return candidate;
      }
    }
  } catch {
    // ignore URL parsing errors
  }
  return null;
}

function updateFavicon(logoUrl?: string | null) {
  if (!logoUrl) return;
  try {
    let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = logoUrl;
  } catch {
    // ignore favicon update errors
  }
}

export const applyBrandCssVars = (inst: Partial<InstanciaPublica> | null) => {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--brand-primary', inst?.color_primario || GLOBAL_PLATFORM_THEME.color_primario);
  root.style.setProperty('--brand-primary-hover', inst?.color_primario_hover || GLOBAL_PLATFORM_THEME.color_primario_hover);
  root.style.setProperty('--brand-secondary', inst?.color_secundario || GLOBAL_PLATFORM_THEME.color_secundario);
  root.style.setProperty('--brand-canvas', inst?.color_fondo || GLOBAL_PLATFORM_THEME.color_fondo);

  const appName = inst?.nombre_app || GLOBAL_PLATFORM_THEME.nombre_app;
  const subtitle = inst?.subtitulo || GLOBAL_PLATFORM_THEME.subtitulo;
  document.title = inst?.nombre ? `${appName} — ${inst.nombre}` : `${appName} — ${subtitle}`;

  if (inst?.logo_url) {
    updateFavicon(inst.logo_url);
  }
};

export const TenantProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [slugFromUrl, setSlugFromUrl] = useState<string | null>(() => extractSlugFromLocation());
  const [instancia, setInstanciaState] = useState<InstanciaPublica | null>(null);
  const [isLoadingBrand, setIsLoadingBrand] = useState<boolean>(() => Boolean(extractSlugFromLocation()));
  const [notFoundError, setNotFoundError] = useState<boolean>(false);

  useEffect(() => {
    const onPopState = () => {
      setSlugFromUrl(extractSlugFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const applyBrandTheme = useCallback((inst: Partial<InstanciaPublica> | null) => {
    applyBrandCssVars(inst);
  }, []);

  const setInstancia = useCallback((inst: InstanciaPublica | null) => {
    setInstanciaState(inst);
    if (inst) {
      setNotFoundError(false);
      applyBrandCssVars(inst);
    } else {
      applyBrandCssVars(null);
    }
  }, []);

  const refreshInstancia = useCallback(
    async (slugOverride?: string | null) => {
      const targetSlug = slugOverride !== undefined ? slugOverride : slugFromUrl;
      if (!targetSlug) {
        setInstanciaState(null);
        setNotFoundError(false);
        setIsLoadingBrand(false);
        applyBrandCssVars(null);
        return;
      }

      setIsLoadingBrand(true);
      setNotFoundError(false);
      try {
        const res = await fetch(`/api/instancias/public/${encodeURIComponent(targetSlug)}`);
        if (res.status === 404) {
          setNotFoundError(true);
          setInstanciaState(null);
          applyBrandCssVars(null);
          return;
        }
        if (res.ok) {
          const data: InstanciaPublica = await res.json();
          setInstanciaState(data);
          applyBrandCssVars(data);
        }
      } catch {
        applyBrandCssVars(null);
      } finally {
        setIsLoadingBrand(false);
      }
    },
    [slugFromUrl],
  );

  useEffect(() => {
    void refreshInstancia(slugFromUrl);
  }, [refreshInstancia, slugFromUrl]);

  const isGlobalMode = !slugFromUrl;

  const terminologia = useMemo(
    () => getTerminologia(instancia?.modalidad || 'superior'),
    [instancia?.modalidad],
  );

  const value = useMemo<TenantContextValue>(
    () => ({
      instancia,
      setInstancia,
      terminologia,
      slugFromUrl,
      isGlobalMode,
      isLoadingBrand,
      notFoundError,
      applyBrandTheme,
      refreshInstancia,
    }),
    [
      instancia,
      setInstancia,
      terminologia,
      slugFromUrl,
      isGlobalMode,
      isLoadingBrand,
      notFoundError,
      applyBrandTheme,
      refreshInstancia,
    ],
  );

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
};

export function useTenant(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    throw new Error('useTenant debe usarse dentro de TenantProvider');
  }
  return ctx;
}
