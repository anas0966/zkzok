/**
 * The trackers card of the preferences screen (Figma 98, P3-06e, ADR-0024): each tracker the
 * store added with its id and an on/off switch, a menu to edit or remove it, and "Add pixel"
 * for the ones not added yet. Ids are checked against each tracker's format before they join
 * the form; the store loads them only after the shopper's cookie consent.
 * @module admin
 */
import {
  isTrackerIdValid,
  readTrackerIdExample,
  TRACKER_NAMES,
  TRACKER_PROVIDERS,
  type TrackerProvider,
} from '@zkzok/core/online-store/trackers';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  Icon,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@zkzok/ui';
import { useEffect, useState } from 'react';
import type { OnlineStoreCatalog } from './messages.ts';
import { removeTracker, writeTracker, type TrackerForm } from './preferences-form.ts';

/** What the dialog edits: a new tracker, or an added one. */
type OpenTracker = TrackerForm | 'new' | null;

/** Props of `TrackersCard`. */
export interface TrackersCardProps {
  readonly trackers: readonly TrackerForm[];
  readonly readOnly: boolean;
  /** Replaces the form's trackers. */
  readonly onChange: (trackers: TrackerForm[]) => void;
}

/**
 * The trackers card: the list, each tracker's switch and menu, and the add dialog.
 *
 * @param props - The trackers, whether the person may change them, and the form's setter.
 * @returns The card.
 */
export function TrackersCard({
  trackers,
  readOnly,
  onChange,
}: TrackersCardProps): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const [open, setOpen] = useState<OpenTracker>(null);
  const free = TRACKER_PROVIDERS.filter(
    (provider) => !trackers.some((tracker) => tracker.provider === provider),
  );
  return (
    <Card>
      <CardHeader
        title={t('onlineStore.preferences.trackers.title')}
        description={t('onlineStore.preferences.trackers.help')}
      >
        {!readOnly && free.length > 0 && (
          <Button
            variant="outline"
            icon="plus"
            className="self-start"
            onClick={() => {
              setOpen('new');
            }}
          >
            {t('onlineStore.preferences.trackers.add')}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {trackers.length === 0 ? (
          <p className="text-body-small text-muted-foreground">
            {t('onlineStore.preferences.trackers.empty')}
          </p>
        ) : (
          <ul
            className="flex flex-col gap-2"
            aria-label={t('onlineStore.preferences.trackers.title')}
          >
            {trackers.map((tracker) => {
              const name = TRACKER_NAMES[tracker.provider];
              return (
                <li
                  key={tracker.provider}
                  className="flex items-center gap-3 rounded-lg border border-border p-3"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <Icon name="chart" size={16} />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-label-default">{name}</span>
                    <span className="truncate text-body-small text-muted-foreground" dir="ltr">
                      {tracker.trackerId}
                    </span>
                  </div>
                  <Switch
                    aria-label={t('onlineStore.preferences.trackers.run', { name })}
                    checked={tracker.enabled}
                    disabled={readOnly}
                    onCheckedChange={(enabled) => {
                      onChange(writeTracker(trackers, { ...tracker, enabled }));
                    }}
                  />
                  {!readOnly && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          icon="more"
                          variant="ghost"
                          label={t('onlineStore.preferences.trackers.actions', { name })}
                        />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          icon="pencil"
                          onSelect={() => {
                            setOpen(tracker);
                          }}
                        >
                          {t('onlineStore.preferences.trackers.edit')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          icon="trash"
                          destructive
                          onSelect={() => {
                            onChange(removeTracker(trackers, tracker.provider));
                          }}
                        >
                          {t('onlineStore.preferences.trackers.remove')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      <TrackerDialog
        tracker={open}
        providers={free}
        onClose={() => {
          setOpen(null);
        }}
        onSave={(tracker) => {
          onChange(writeTracker(trackers, tracker));
          setOpen(null);
        }}
      />
    </Card>
  );
}

/**
 * The dialog that adds a tracker (one not added yet) or edits an added one's id.
 *
 * @param props - The tracker, the trackers that may be added, and what to do after.
 * @param props.tracker - The added tracker, `new`, or null when closed.
 * @param props.providers - The trackers not added yet.
 * @param props.onClose - Closes the dialog.
 * @param props.onSave - Adds or replaces the tracker (turned on).
 * @returns The dialog.
 */
function TrackerDialog({
  tracker,
  providers,
  onClose,
  onSave,
}: {
  readonly tracker: OpenTracker;
  readonly providers: readonly TrackerProvider[];
  readonly onClose: () => void;
  readonly onSave: (tracker: TrackerForm) => void;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const editing = tracker !== null && tracker !== 'new' ? tracker : null;
  const [provider, setProvider] = useState<TrackerProvider | ''>('');
  const [trackerId, setTrackerId] = useState('');
  const [checked, setChecked] = useState(false);

  // Each opening starts from the tracker, or from the first one not added yet.
  useEffect(() => {
    if (tracker === null) return;
    setProvider(editing?.provider ?? providers[0] ?? '');
    setTrackerId(editing?.trackerId ?? '');
    setChecked(false);
  }, [tracker]);

  const id = trackerId.trim();
  const valid = provider !== '' && isTrackerIdValid(provider, id);
  const save = () => {
    setChecked(true);
    if (valid) onSave({ provider, trackerId: id, enabled: editing?.enabled ?? true });
  };

  return (
    <Dialog
      open={tracker !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t(
          editing
            ? 'onlineStore.preferences.trackers.editTitle'
            : 'onlineStore.preferences.trackers.addTitle',
        )}
        description={t('onlineStore.preferences.trackers.consentNote')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="button" disabled={provider === '' || id === ''} onClick={save}>
              {t('onlineStore.preferences.trackers.save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <FormField label={t('onlineStore.preferences.trackers.provider')}>
            <Select
              value={provider}
              disabled={editing !== null}
              onValueChange={(value) => {
                setProvider(value as TrackerProvider);
                setChecked(false);
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(editing ? [editing.provider] : providers).map((option) => (
                  <SelectItem key={option} value={option}>
                    {TRACKER_NAMES[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            label={t('onlineStore.preferences.trackers.id')}
            helper={
              provider === ''
                ? undefined
                : t('onlineStore.preferences.trackers.idExample', {
                    example: readTrackerIdExample(provider),
                  })
            }
            error={checked && !valid ? t('onlineStore.preferences.trackers.idError') : undefined}
          >
            <Input
              value={trackerId}
              maxLength={64}
              dir="ltr"
              autoComplete="off"
              onChange={(event) => {
                setTrackerId(event.target.value);
                setChecked(false);
              }}
            />
          </FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}
