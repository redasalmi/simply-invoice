import * as KobalteDialog from '@kobalte/core/dialog';
import type { JSX } from '@solidjs/web';
import { omit } from 'solid-js';
import { XIcon } from '~/components/ui/icons';
import { cn } from '~/lib/cn';

export const Dialog = KobalteDialog.Root;
export const DialogTrigger = KobalteDialog.Trigger;

export function DialogContent(
  props: KobalteDialog.DialogContentProps & { class?: string; children?: JSX.Element },
) {
  const rest = omit(props, 'class', 'children');
  return (
    <KobalteDialog.Portal>
      <KobalteDialog.Overlay class="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px]" />
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4">
        <KobalteDialog.Content
          class={cn(
            'relative w-full max-w-md rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-lg focus:outline-none',
            props.class,
          )}
          {...rest}
        >
          {props.children}
          <KobalteDialog.CloseButton
            aria-label="Close dialog"
            class="absolute top-4 right-4 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <XIcon />
          </KobalteDialog.CloseButton>
        </KobalteDialog.Content>
      </div>
    </KobalteDialog.Portal>
  );
}

export function DialogTitle(props: KobalteDialog.DialogTitleProps & { class?: string }) {
  const rest = omit(props, 'class');
  return <KobalteDialog.Title class={cn('text-base font-semibold', props.class)} {...rest} />;
}

export function DialogDescription(
  props: KobalteDialog.DialogDescriptionProps & { class?: string },
) {
  const rest = omit(props, 'class');
  return (
    <KobalteDialog.Description
      class={cn('mt-1.5 text-sm text-muted-foreground', props.class)}
      {...rest}
    />
  );
}
