type Props = {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
};

export function PaginationControls({ page, totalPages, onPageChange, disabled = false }: Props) {
  if (totalPages <= 1) return null;

  return (
    <nav className="management-pagination" aria-label="Paginação dos registros">
      <button type="button" disabled={disabled || page <= 1} onClick={() => onPageChange(Math.max(1, page - 1))}>
        <span aria-hidden="true">‹</span> Anterior
      </button>
      <span className="pagination-status" aria-live="polite">Página {page} de {totalPages}</span>
      <button type="button" disabled={disabled || page >= totalPages} onClick={() => onPageChange(Math.min(totalPages, page + 1))}>
        Próxima <span aria-hidden="true">›</span>
      </button>
    </nav>
  );
}
