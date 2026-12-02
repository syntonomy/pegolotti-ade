import { useContext, type ComponentProps } from 'react'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { cn } from '@/lib/class-names'
import { PegolottiBusinessWorkspace } from './pegolotti-business-workspace'

export function PegolottiDetailDialog({
  onClose,
  children,
  className,
  ...props
}: ComponentProps<typeof DialogContent> & { onClose: () => void }): React.JSX.Element {
  const container = useContext(PegolottiBusinessWorkspace)?.assistantDetailContainer
  return (
    <PortalContainerContext.Provider value={container ?? undefined}>
      <Dialog open modal={!container} onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          {...props}
          className={cn(
            className,
            container &&
              'absolute inset-0 h-full w-full max-w-none max-h-full translate-none rounded-none border-0 bg-card shadow-none sm:max-w-none lg:max-w-none'
          )}
          onOpenAutoFocus={container ? (event) => event.preventDefault() : props.onOpenAutoFocus}
          onInteractOutside={
            container ? (event) => event.preventDefault() : props.onInteractOutside
          }
        >
          {children}
        </DialogContent>
      </Dialog>
    </PortalContainerContext.Provider>
  )
}
