import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { InstanciaPublica } from '../types';
import { getTerminologia, type Terminologia } from '../utils/terminology';

interface TenantContextValue {
  instancia: InstanciaPublica | null;
  setInstancia: (inst: InstanciaPublica | null) => void;
  terminologia: Terminologia;
  slugFromUrl: string | null;
  isLoadingBrand: boolean;
  notFoundError: boolean;
  applyBrandTheme: (inst: Partial<InstanciaPublica> | null) => void;
  refreshInstancia: (slugOverride?: string | null) => Promise<void>;
}

const DEFAULT_BRAND = {
  color_primario: '#DA291C',
  color_primario_hover: '#B82116',
  color_secundario: '#3D3935',
  color_fondo: '#F3F3F3',
  nombre_app: 'EvalUA',
  subtitulo: 'Evaluación y lectura automática.',
};

const TenantContext = createContext<TenantContextValue | null>(null);

function extractSlugFromLocation(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('instancia')?.trim().toLowerCase();
    if (fromQuery) return fromQuery;

    const match = window.location.pathname.match(/^\/instancia\/([a-z0-9-]+)\/?$/i);
    if (match && match[1]) return match[1].toLowerCase();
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
  root.style.setProperty('--brand-primary', inst?.color_primario || DEFAULT_BRAND.color_primario);
  root.style.setProperty('--brand-primary-hover', inst?.color_primario_hover || DEFAULT_BRAND.color_primario_hover);
  root.style.setProperty('--brand-secondary', inst?.color_secundario || DEFAULT_BRAND.color_secundario);
  root.style.setProperty('--brand-canvas', inst?.color_fondo || DEFAULT_BRAND.color_fondo);

  const appName = inst?.nombre_app || DEFAULT_BRAND.nombre_app;
  const subtitle = inst?.subtitulo || DEFAULT_BRAND.subtitulo;
  document.title = `${appName} — ${subtitle}`;

  if (inst?.logo_url) {
    updateFavicon(inst.logo_url);
  }
};

export const TenantProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [slugFromUrl] = useState<string | null>(() => extractSlugFromLocation());
  const [instancia, setInstanciaState] = useState<InstanciaPublica | null>(null);
  const [isLoadingBrand, setIsLoadingBrand] = useState<boolean>(true);
  const [notFoundError, setNotFoundError] = useState<boolean>(false);

  const applyBrandTheme = useCallback((inst: Partial<InstanciaPublica> | null) => {
    applyBrandCssVars(inst);
  }, []);

  const setInstancia = useCallback((inst: InstanciaPublica | null) => {
    setInstanciaState(inst);
    if (inst) {
      setNotFoundError(false);
      applyBrandCssVars(inst);
    }
  }, []);

  const refreshInstancia = useCallback(
    async (slugOverride?: string | null) => {
      const targetSlug = slugOverride !== undefined ? slugOverride : slugFromUrl;
      setIsLoadingBrand(true);
      setNotFoundError(false);
      try {
        const url = targetSlug
          ? `/api/instancias/public/${encodeURIComponent(targetSlug)}`
          : '/api/instancias/default';
        const res = await fetch(url);
        if (res.status === 404 && targetSlug) {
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
        // Keep current/default theme if offline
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
