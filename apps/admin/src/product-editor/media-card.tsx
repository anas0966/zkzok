/**
 * The editor's media card (Figma 18 "Media", 218 top): upload images straight to storage
 * (chosen or dropped, with progress), the first one as the cover, reorder by dragging or
 * with move buttons for the keyboard, alternative text, and removal. Files the server would
 * refuse (type, size) are refused here first; its own check still has the last word.
 * @module admin
 */
import { MEDIA_LIMITS, MEDIA_TYPES, type MediaType } from '@zkzok/core/media/rules';
import { useI18n } from '@zkzok/i18n/react';
import {
  Card,
  CardContent,
  CardHeader,
  Icon,
  IconButton,
  Input,
  Progress,
  mergeClassNames,
} from '@zkzok/ui';
import { useId, useRef, useState } from 'react';
import { GraphqlRequestError } from '../graphql-client.ts';
import type { ProductCatalog } from '../messages.ts';
import { uploadProductImage, type ProductImage } from '../products-api.ts';

/** An image on the product, with its alternative text as edited. */
export interface MediaItem {
  readonly image: ProductImage;
  readonly alt: string;
}

/** An upload in progress, or one that failed. */
interface PendingUpload {
  readonly key: string;
  readonly name: string;
  readonly progress: number;
  readonly error: keyof ProductCatalog | null;
}

/** Props of `MediaCard`. */
export interface MediaCardProps {
  readonly storeId: string;
  readonly items: readonly MediaItem[];
  readonly onChange: (items: readonly MediaItem[]) => void;
  readonly readOnly: boolean;
  /** The most images (a product's limit by default; a collection has one, P2-06). */
  readonly maxItems?: number;
  /** The card's title (Media by default; a collection's Image). */
  readonly title?: string;
}

/**
 * Says why a file cannot be uploaded before sending it, as the server would.
 *
 * @param file - The chosen file.
 * @returns The message key, or `null` when it may be sent.
 */
function checkImageFile(file: {
  readonly type: string;
  readonly size: number;
}): keyof ProductCatalog | null {
  if (!MEDIA_TYPES.includes(file.type as MediaType)) return 'admin.productEditor.media.errorType';
  if (file.size > MEDIA_LIMITS.maxBytes) return 'admin.productEditor.media.errorSize';
  if (file.size === 0) return 'admin.productEditor.media.errorType';
  return null;
}

/**
 * Says why an upload failed.
 *
 * @param error - What the upload threw.
 * @returns The message key.
 */
function readUploadErrorKey(error: unknown): keyof ProductCatalog {
  if (error instanceof GraphqlRequestError && error.field === 'file') {
    return 'admin.productEditor.media.errorNotImage';
  }
  if (error instanceof GraphqlRequestError && error.code === 'VALIDATION') {
    return 'admin.productEditor.media.errorType';
  }
  return 'admin.productEditor.media.errorUpload';
}

/**
 * Moves an item in a list.
 *
 * @param items - The list.
 * @param from - The item's place.
 * @param to - Its new place.
 * @returns A new list.
 */
export function moveListItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined || to < 0 || to > next.length) return [...items];
  next.splice(to, 0, moved);
  return next;
}

/**
 * The media card.
 *
 * @param props - Store, images, change handler and read-only.
 * @returns The card.
 */
export function MediaCard({
  storeId,
  items,
  onChange,
  readOnly,
  maxItems = MEDIA_LIMITS.perProduct,
  title,
}: MediaCardProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const cardTitle = title ?? t('admin.productEditor.media.title');
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<readonly PendingUpload[]>([]);
  const [dragged, setDragged] = useState<number | null>(null);
  const [dropActive, setDropActive] = useState(false);
  // The latest list, for uploads that finish after other changes.
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const update = (key: string, change: Partial<PendingUpload>): void => {
    setPending((previous) =>
      previous.map((upload) => (upload.key === key ? { ...upload, ...change } : upload)),
    );
  };

  const addFiles = (files: readonly File[]): void => {
    const room = maxItems - itemsRef.current.length;
    for (const [index, file] of files.entries()) {
      const key = `${file.name}-${String(Date.now())}-${String(index)}`;
      const refused = index >= room ? 'admin.productEditor.media.errorCount' : checkImageFile(file);
      setPending((previous) => [
        ...previous,
        { key, name: file.name, progress: 0, error: refused },
      ]);
      if (refused) continue;
      uploadProductImage(storeId, file, (progress) => {
        update(key, { progress });
      }).then(
        (image) => {
          setPending((previous) => previous.filter((upload) => upload.key !== key));
          // Uploads can finish together: build on the latest list, not the rendered one.
          const next = [...itemsRef.current, { image, alt: '' }];
          itemsRef.current = next;
          onChange(next);
        },
        (error: unknown) => {
          update(key, { error: readUploadErrorKey(error) });
        },
      );
    }
  };

  return (
    <Card>
      <CardHeader
        title={cardTitle}
        description={t('admin.productEditor.media.count', { count: items.length })}
      />
      <CardContent className="flex flex-col gap-4">
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label={cardTitle}>
          {items.map((item, index) => (
            <li
              key={item.image.id}
              draggable={!readOnly}
              onDragStart={() => {
                setDragged(index);
              }}
              onDragOver={(event) => {
                if (dragged !== null) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged !== null && dragged !== index)
                  onChange(moveListItem(items, dragged, index));
                setDragged(null);
              }}
              onDragEnd={() => {
                setDragged(null);
              }}
              className={mergeClassNames(
                'flex flex-col gap-2 rounded-lg border border-border p-2',
                index === 0 && 'col-span-2 row-span-2',
                dragged === index && 'opacity-50',
              )}
            >
              <div className="relative overflow-hidden rounded-md bg-muted">
                <img
                  crossOrigin="anonymous"
                  src={index === 0 ? item.image.preview : item.image.thumbnail}
                  alt={item.alt}
                  className="aspect-square w-full object-cover"
                  loading="lazy"
                />
                {index === 0 && (
                  <span className="absolute start-2 top-2 rounded-md bg-background/90 px-2 py-0.5 text-label-small">
                    {t('admin.productEditor.media.cover')}
                  </span>
                )}
              </div>
              <Input
                aria-label={t('admin.productEditor.media.alt', { position: index + 1 })}
                placeholder={t('admin.productEditor.media.altPlaceholder')}
                value={item.alt}
                maxLength={MEDIA_LIMITS.altLength}
                disabled={readOnly}
                onChange={(event) => {
                  onChange(
                    items.map((other, at) =>
                      at === index ? { ...other, alt: event.target.value } : other,
                    ),
                  );
                }}
              />
              {!readOnly && (
                <div className="flex items-center justify-between gap-1">
                  <IconButton
                    type="button"
                    icon="left"
                    variant="ghost"
                    size="sm"
                    label={t('admin.productEditor.media.moveEarlier', { position: index + 1 })}
                    disabled={index === 0}
                    onClick={() => {
                      onChange(moveListItem(items, index, index - 1));
                    }}
                  />
                  <IconButton
                    type="button"
                    icon="trash"
                    variant="ghost"
                    size="sm"
                    label={t('admin.productEditor.media.remove', { position: index + 1 })}
                    onClick={() => {
                      onChange(items.filter((_, at) => at !== index));
                    }}
                  />
                  <IconButton
                    type="button"
                    icon="right"
                    variant="ghost"
                    size="sm"
                    label={t('admin.productEditor.media.moveLater', { position: index + 1 })}
                    disabled={index === items.length - 1}
                    onClick={() => {
                      onChange(moveListItem(items, index, index + 1));
                    }}
                  />
                </div>
              )}
            </li>
          ))}
          {!readOnly && items.length < maxItems && (
            <li>
              <label
                htmlFor={inputId}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDropActive(true);
                }}
                onDragLeave={() => {
                  setDropActive(false);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setDropActive(false);
                  if (dragged === null) addFiles([...event.dataTransfer.files]);
                }}
                className={mergeClassNames(
                  'flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-label-default text-muted-foreground hover:bg-muted focus-within:ring-2 focus-within:ring-ring',
                  dropActive && 'bg-muted',
                )}
              >
                <Icon name="upload" size={20} />
                {t('admin.productEditor.media.add')}
                <input
                  ref={inputRef}
                  id={inputId}
                  type="file"
                  accept={MEDIA_TYPES.join(',')}
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    addFiles([...(event.target.files ?? [])]);
                    event.target.value = '';
                  }}
                />
              </label>
            </li>
          )}
        </ol>
        {pending.length > 0 && (
          <ul className="flex flex-col gap-2" aria-live="polite">
            {pending.map((upload) => (
              <li key={upload.key} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 text-body-small">
                  <bdi className="truncate">{upload.name}</bdi>
                  {upload.error ? (
                    <span className="flex items-center gap-2 text-destructive">
                      {t(upload.error)}
                      <IconButton
                        type="button"
                        icon="x"
                        variant="ghost"
                        size="sm"
                        label={t('common.close')}
                        onClick={() => {
                          setPending((previous) =>
                            previous.filter((other) => other.key !== upload.key),
                          );
                        }}
                      />
                    </span>
                  ) : (
                    <span className="text-muted-foreground">
                      {t('admin.productEditor.media.uploading')}
                    </span>
                  )}
                </div>
                {!upload.error && (
                  <Progress
                    value={Math.round(upload.progress * 100)}
                    aria-label={t('admin.productEditor.media.progress', { name: upload.name })}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {!readOnly && (
          <p className="text-body-small text-muted-foreground">
            {t('admin.productEditor.media.hint')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
