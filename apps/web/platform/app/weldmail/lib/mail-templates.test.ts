import { beforeEach, describe, expect, it } from 'vitest';
import {
  customVariables,
  placeTemplateCaret,
  renderValues,
  templateVariableDefinitions,
  variableLabel,
  variableNames,
} from './mail-templates';
import { sanitizeTemplateHtml } from './signature';

const template = {
  subject: 'Quote {{ quote-number }} for {{company}}',
  htmlContent: '<p>Hi {{first_name}}, please answer by {{due_date}}.</p>',
  textContent: 'Hi {{first_name}}, please answer by {{due_date}}.',
};

describe('template variables', () => {
  it('finds each variable once, in the forms the server accepts', () => {
    expect(variableNames('{{a}} {{ b.c }} {{a}}', null, undefined, '{{d-e}} {x} {{}}')).toEqual(['a', 'b.c', 'd-e']);
  });

  it('asks only for the variables a send does not fill', () => {
    expect(customVariables(template)).toEqual(['quote-number', 'due_date']);
  });

  it('keeps what was known about a variable and drops the ones no longer used', () => {
    const due = { name: 'due_date', type: 'date' as const, description: 'Answer before' };
    expect(templateVariableDefinitions(template, [due, { name: 'gone', type: 'text' }])).toEqual([
      { name: 'quote-number', type: 'text' },
      due,
    ]);
  });

  it('gives the renderer the placeholder itself for a send variable and for an empty value', () => {
    expect(renderValues(template, { 'quote-number': ' 42 ', due_date: '  ', first_name: 'Typed' })).toEqual({
      'quote-number': '42',
      company: '{{company}}',
      first_name: '{{first_name}}',
      due_date: '{{due_date}}',
    });
  });

  it('names required variables the text does not use, so the render accepts them', () => {
    expect(renderValues({ subject: 'Hi', htmlContent: '<p>Hi</p>', requiredVariables: ['code'] }, {})).toEqual({
      code: '{{code}}',
    });
  });

  it('labels a variable by its name', () => {
    expect(variableLabel('due_date')).toBe('Due date');
    expect(variableLabel('_')).toBe('_');
  });
});

describe('sanitizeTemplateHtml', () => {
  it('keeps headings and drops scripts and handlers', () => {
    expect(sanitizeTemplateHtml('<h2 onclick="x()">Hi</h2><script>x()</script><img src="x" onerror="x()">')).toBe(
      '<h2>Hi</h2><img src="x">',
    );
  });
});

describe('placeTemplateCaret', () => {
  let editor: HTMLDivElement;
  const caret = () => document.getSelection()!.getRangeAt(0);

  beforeEach(() => {
    document.body.innerHTML = '';
    editor = document.createElement('div');
    editor.contentEditable = 'true';
    document.body.append(editor);
  });

  const rangeIn = (node: Node) => {
    const range = document.createRange();
    range.setStart(node, 0);
    range.collapse(true);
    return range;
  };

  it('stays where the caret was', () => {
    editor.innerHTML = '<div>One</div><div>Two</div>';
    placeTemplateCaret(editor, rangeIn(editor.lastChild!.firstChild!));
    expect(caret().startContainer).toBe(editor.lastChild!.firstChild);
  });

  it('goes to the end when the caret was elsewhere', () => {
    editor.innerHTML = '<div>One</div>';
    placeTemplateCaret(editor, rangeIn(document.body));
    expect(caret().startContainer).toBe(editor);
    expect(caret().startOffset).toBe(1);
  });

  it('uses the empty line above the signature of a new mail', () => {
    editor.innerHTML = '<div><br></div><div data-weld-signature="s"><br>Kind regards</div>';
    placeTemplateCaret(editor, null);
    expect(caret().startContainer).toBe(editor.firstChild);
    expect(editor.children).toHaveLength(2);
  });

  it('adds a line above the signature after text, also when the caret was in the signature', () => {
    editor.innerHTML = '<div>One</div><div data-weld-signature="s"><br>Kind regards</div>';
    placeTemplateCaret(editor, rangeIn(editor.lastChild!));
    expect(editor.innerHTML).toBe('<div>One</div><div><br></div><div data-weld-signature="s"><br>Kind regards</div>');
    expect(caret().startContainer).toBe(editor.children[1]);
  });
});
