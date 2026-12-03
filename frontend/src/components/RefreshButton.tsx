import type { ButtonHTMLAttributes } from 'react';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  loading?: boolean;
};

export function RefreshButton({ loading = false, disabled = false, className = '', ...props }: Props) {
  return (
    <button
      {...props}
      type="button"
      className={`refresh-button ${className}`.trim()}
      disabled={disabled || loading}
      aria-label={loading ? 'Atualizando dados' : 'Atualizar dados'}
      aria-busy={loading}
    >
      <svg className={loading ? 'refresh-icon is-loading' : 'refresh-icon'} viewBox="0 0 20 20" fill="none" aria-hidden="true">
        <path d="M16.5 7.5A6.75 6.75 0 0 0 4.9 4.9L3.5 6.3M3.5 6.3V2.9M3.5 6.3h3.4M3.5 12.5a6.75 6.75 0 0 0 11.6 2.6l1.4-1.4m0 0v3.4m0-3.4h-3.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{loading ? 'Atualizando…' : 'Atualizar'}</span>
    </button>
  );
}
