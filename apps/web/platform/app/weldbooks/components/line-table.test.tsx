import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  LineCell,
  LineRemoveCell,
  LineRow,
  LineTable,
  LineTableBody,
  LineTableHead,
  LineTableHeader,
} from './line-table';

describe('LineTable', () => {
  it('names a field above it for a stacked line, without repeating the name to a screen reader', () => {
    render(
      <LineTable>
        <LineTableHeader>
          <LineRow>
            <LineTableHead>Debit</LineTableHead>
          </LineRow>
        </LineTableHeader>
        <LineTableBody>
          <LineRow>
            <LineCell label="Debit" className="col-span-3">
              <input aria-label="Debit" />
            </LineCell>
            <LineRemoveCell>
              <button type="button">Remove</button>
            </LineRemoveCell>
          </LineRow>
        </LineTableBody>
      </LineTable>,
    );
    const field = screen.getByRole('textbox', { name: 'Debit' });
    const label = field.previousElementSibling;
    expect(label).toHaveTextContent('Debit');
    expect(label).toHaveAttribute('aria-hidden', 'true');
    // The caller's width wins over the full row a field takes by default.
    expect(field.closest('td')).toHaveClass('col-span-3');
    expect(field.closest('td')).not.toHaveClass('col-span-6');
  });

  it('shows no label for a cell without one', () => {
    render(
      <LineTable>
        <LineTableBody>
          <LineRow>
            <LineCell>€ 12,00</LineCell>
          </LineRow>
        </LineTableBody>
      </LineTable>,
    );
    expect(screen.getByRole('cell').children).toHaveLength(0);
  });
});
