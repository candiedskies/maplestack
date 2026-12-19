import { useEffect } from 'react';

interface PageMetaOptions {
  title: string;
  description: string;
  path?: string;
  noindex?: boolean;
}

function upsertMeta(
  attribute: 'name' | 'property',
  key: string,
  content: string,
) {
  let element = document.head.querySelector<HTMLMetaElement>(
    `meta[${attribute}="${key}"]`,
  );
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }
  element.setAttribute('content', content);
}

function baseUrl(): string {
  const meta = document.head.querySelector<HTMLMetaElement>(
    'meta[name="app-base-url"]',
  );
  const value = meta?.content?.trim() ?? '';
  if (/^https?:\/\//i.test(value)) return value.replace(/\/+$/, '');
  return window.location.origin;
}

export function usePageMeta({
  title,
  description,
  path,
  noindex = false,
}: PageMetaOptions) {
  useEffect(() => {
    document.title = title;
    const base = baseUrl();
    const routePath = path ?? window.location.pathname;
    const canonical = `${base}${routePath === '/' ? '/' : routePath}`;
    const image = `${base}/og-image.png`;

    upsertMeta('name', 'description', description);
    upsertMeta(
      'name',
      'robots',
      noindex ? 'noindex, nofollow' : 'index, follow',
    );
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', canonical);
    upsertMeta('property', 'og:type', 'website');
    upsertMeta('property', 'og:image', image);
    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', image);

    let link = document.head.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]',
    );
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = canonical;
  }, [title, description, path, noindex]);
}
