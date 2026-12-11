/**
 * The description editor (Figma 18): TipTap (ADR-0018) with the toolbar the design shows:
 * bold, italic, underline, bullet and numbered lists, and links. It writes HTML, which the
 * server sanitizes (ADR-0016); only what the allowlist keeps is offered here.
 * @module admin
 */
import { useI18n } from '@zkzok/i18n/react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Button, IconButton, Input, mergeClassNames } from '@zkzok/ui';
import { useEffect, useId, useState } from 'react';
import type { ProductCatalog } from '../messages.ts';

/** Props of `RichTextEditor`. */
export interface RichTextEditorProps {
  /** The HTML, as saved. */
  readonly value: string;
  readonly onChange: (html: string) => void;
  /** The id of the element naming the editor (its field label). */
  readonly labelledBy: string;
  readonly readOnly?: boolean;
}

/** One toolbar button: its label key, what it shows, and the command. */
interface ToolbarAction {
  readonly key: 'bold' | 'italic' | 'underline' | 'bulletList' | 'orderedList';
  /** A letter of its name (B, I, U); the list buttons draw a list instead (`glyph`). */
  readonly text: string;
  readonly glyph?: 'bullets' | 'numbers';
  readonly run: (editor: Editor) => void;
}

/** The toolbar of Figma 18, left to right (mirrored in Arabic). */
const TOOLBAR: readonly ToolbarAction[] = [
  { key: 'bold', text: 'B', run: (editor) => editor.chain().focus().toggleBold().run() },
  { key: 'italic', text: 'I', run: (editor) => editor.chain().focus().toggleItalic().run() },
  { key: 'underline', text: 'U', run: (editor) => editor.chain().focus().toggleUnderline().run() },
  {
    key: 'bulletList',
    text: '',
    glyph: 'bullets',
    run: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    key: 'orderedList',
    text: '',
    glyph: 'numbers',
    run: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
];

/**
 * A small drawing of a list (dots or numbers, then lines), for the list buttons: no text, so
 * the button's name is its label alone.
 *
 * @param props - Whether the list is numbered.
 * @returns The drawing.
 */
function ListGlyph({ numbered }: { readonly numbered: boolean }): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="rtl:-scale-x-100">
      {[3, 8, 13].map((y) => (
        <g key={y}>
          {numbered ? (
            <rect x="1" y={y - 1.5} width="2" height="3" rx="0.5" fill="currentColor" />
          ) : (
            <circle cx="2" cy={y} r="1.25" fill="currentColor" />
          )}
          <rect x="5.5" y={y - 0.75} width="9.5" height="1.5" rx="0.75" fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

/**
 * Tells whether a typed link is one the server keeps (http, https or mailto).
 *
 * @param href - The link as typed.
 * @returns True when allowed.
 */
function isAllowedLink(href: string): boolean {
  return /^(?:https?:\/\/|mailto:)\S+$/iu.test(href.trim());
}

/**
 * The description editor.
 *
 * @param props - Value, change handler, the label's id, and read-only.
 * @returns The editor with its toolbar.
 */
export function RichTextEditor({
  value,
  onChange,
  labelledBy,
  readOnly = false,
}: RichTextEditorProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const linkInputId = useId();
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const editor = useEditor({
    immediatelyRender: true,
    editable: !readOnly,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3, 4] },
        code: false,
        codeBlock: false,
        horizontalRule: false,
        strike: false,
        link: {
          openOnClick: false,
          autolink: true,
          protocols: ['http', 'https', 'mailto'],
          HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
        },
      }),
    ],
    content: value,
    editorProps: {
      attributes: {
        'aria-labelledby': labelledBy,
        'aria-multiline': 'true',
        role: 'textbox',
        dir: 'auto',
        class:
          'prose-description min-h-32 px-3 py-2 [&_li]:[unicode-bidi:plaintext] [&_p]:[unicode-bidi:plaintext] [&_p]:text-start text-body-default outline-none [&_ol]:list-decimal [&_ol]:ps-6 [&_ul]:list-disc [&_ul]:ps-6 [&_a]:text-primary [&_a]:underline',
      },
    },
    onUpdate: ({ editor: changed }) => {
      onChange(changed.isEmpty ? '' : changed.getHTML());
    },
  });
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) =>
      Object.fromEntries([
        ...TOOLBAR.map((action) => [action.key, current.isActive(action.key)] as const),
        ['link', current.isActive('link')] as const,
      ]) as Record<ToolbarAction['key'] | 'link', boolean>,
  });

  // A value set from outside (discard, reload) replaces the content.
  useEffect(() => {
    const current = editor.isEmpty ? '' : editor.getHTML();
    if (current !== value) editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  useEffect(() => {
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  const applyLink = (): void => {
    const href = (linkDraft ?? '').trim();
    if (href === '') editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else if (isAllowedLink(href))
      editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    else return;
    setLinkDraft(null);
  };

  return (
    <div
      className={mergeClassNames(
        'rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring',
        readOnly && 'bg-muted',
      )}
    >
      {!readOnly && (
        <div
          role="toolbar"
          aria-label={t('admin.productEditor.description.toolbar')}
          className="flex flex-wrap items-center gap-1 border-b border-border p-1"
        >
          {TOOLBAR.map((action) => (
            <Button
              key={action.key}
              type="button"
              variant="ghost"
              className="h-8 min-w-8 px-2"
              aria-label={t(`admin.productEditor.description.${action.key}`)}
              aria-pressed={active[action.key]}
              onClick={() => {
                action.run(editor);
              }}
            >
              {action.glyph ? (
                <ListGlyph numbered={action.glyph === 'numbers'} />
              ) : (
                <span aria-hidden="true">{action.text}</span>
              )}
            </Button>
          ))}
          <IconButton
            type="button"
            icon="link"
            variant="ghost"
            size="sm"
            label={t('admin.productEditor.description.link')}
            aria-pressed={active.link}
            onClick={() => {
              setLinkDraft(
                (editor.getAttributes('link')['href'] as string | undefined) ?? 'https://',
              );
            }}
          />
        </div>
      )}
      {linkDraft !== null && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
          <label htmlFor={linkInputId} className="text-label-default">
            {t('admin.productEditor.description.linkAddress')}
          </label>
          <Input
            id={linkInputId}
            dir="ltr"
            className="min-w-48 flex-1"
            value={linkDraft}
            aria-invalid={linkDraft.trim() !== '' && !isAllowedLink(linkDraft)}
            onChange={(event) => {
              setLinkDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                applyLink();
              }
            }}
          />
          <Button type="button" variant="outline" onClick={applyLink}>
            {t('admin.productEditor.description.applyLink')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setLinkDraft(null);
            }}
          >
            {t('common.cancel')}
          </Button>
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
