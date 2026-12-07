import Link from "next/link";
import { Icon } from "./icons";

export function LoadingNotice({ label }: { label: string }) {
  return <div className="card loading-notice" role="status"><span className="spinner" aria-hidden="true" />{label}</div>;
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  return <span id={id} className="field-error" aria-live="polite">{message}</span>;
}

export function RecoveryNotice({ title, description, retry, link }: {
  title: string;
  description?: string;
  retry?: { label: string; run: () => void };
  link?: { label: string; href: string };
}) {
  return (
    <section className="recovery-notice">
      <div role="status"><strong>{title}</strong>{description && <p>{description}</p>}</div>
      {retry && <button type="button" className="button button-line" onClick={retry.run}><Icon name="retry" />{retry.label}</button>}
      {link && <Link className="button button-line" href={link.href}>{link.label}</Link>}
    </section>
  );
}
