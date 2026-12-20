import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, BookOpen, Mail, ShieldCheck } from 'lucide-react';
import {
  CONTACT_EMAIL,
  LEGAL_DOCUMENTS,
  type LegalDocumentKind,
} from '../data/legal';
import { usePageMeta } from '../lib/seo';

interface LegalPageProps {
  kind: LegalDocumentKind;
}

export function LegalPage({ kind }: LegalPageProps) {
  const doc = LEGAL_DOCUMENTS[kind];
  const otherKind: LegalDocumentKind = kind === 'privacy' ? 'terms' : 'privacy';
  const other = LEGAL_DOCUMENTS[otherKind];
  const contactHref = `mailto:${CONTACT_EMAIL}`;
  const { hash } = useLocation();

  useEffect(() => {
    if (!hash) return;
    const id = hash.slice(1);
    const timer = window.setTimeout(() => {
      document
        .getElementById(id)
        ?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [hash, kind]);

  usePageMeta({
    title: `${doc.eyebrow} — MapleStack`,
    description: doc.metaDescription,
    path: doc.path,
  });

  return (
    <div className="page legal-page">
      <section className="legal-hero">
        <div className="container legal-hero-inner">
          <span className="eyebrow-pill">
            {kind === 'privacy' ? (
              <ShieldCheck size={14} aria-hidden="true" />
            ) : (
              <BookOpen size={14} aria-hidden="true" />
            )}
            {doc.eyebrow}
          </span>
          <h1>{doc.title}</h1>
          <p className="legal-lede">{doc.intro}</p>
          <p className="legal-updated">Last updated: {doc.updated}</p>
        </div>
      </section>

      <section className="legal-body">
        <div className="container legal-layout">
          <aside className="legal-toc" aria-labelledby="legal-toc-title">
            <h2 id="legal-toc-title">On this page</h2>
            <nav aria-label={`${doc.eyebrow} sections`}>
              <ol>
                {doc.sections.map((section) => (
                  <li key={section.id}>
                    <a href={`#${section.id}`}>{section.heading}</a>
                  </li>
                ))}
              </ol>
            </nav>
          </aside>

          <article className="legal-article">
            {doc.sections.map((section) => (
              <section
                key={section.id}
                id={section.id}
                className="legal-section"
                aria-labelledby={`${section.id}-title`}
              >
                <h2 id={`${section.id}-title`}>{section.heading}</h2>
                {section.paragraphs?.map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
                {section.bullets ? (
                  <ul>
                    {section.bullets.map((bullet, index) => (
                      <li key={index}>{bullet}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}

            <div className="legal-contact">
              <Mail size={20} aria-hidden="true" />
              <div>
                <h2>Contact and abuse reports</h2>
                <p>{doc.contactNote}</p>
                <a href={contactHref}>{CONTACT_EMAIL}</a>
              </div>
            </div>

            <div className="legal-actions">
              <Link to={other.path} className="btn btn-ghost btn-sm">
                {otherKind === 'privacy' ? (
                  <ShieldCheck size={15} aria-hidden="true" />
                ) : (
                  <BookOpen size={15} aria-hidden="true" />
                )}
                Read the {other.shortTitle}
              </Link>
              <Link to="/" className="btn btn-ghost btn-sm">
                <ArrowLeft size={15} aria-hidden="true" />
                Back to projects
              </Link>
            </div>
          </article>
        </div>
      </section>
    </div>
  );
}
