import { Package } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'

export function PegolottiCatalogueImage({
  product,
  gallery,
  readImage,
  className
}: {
  product: PegolottiCatalogueProduct
  gallery: boolean
  readImage: NonNullable<Window['api']['pegolotti']>['catalogueProductImage']
  className?: string
}): React.JSX.Element {
  const frame = useRef<HTMLSpanElement>(null)
  const [image, setImage] = useState<string | null>(null)
  const { id, imageUrl, supplierId } = product

  useEffect(() => {
    if (!frame.current || !imageUrl) {
      return
    }
    let active = true
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect()
        void readImage(supplierId, id)
          .then((data) => {
            if (active) {
              setImage(data)
            }
          })
          .catch(() => undefined)
      }
    })
    observer.observe(frame.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [id, imageUrl, readImage, supplierId])

  return (
    <span
      ref={frame}
      className={cn(
        'grid shrink-0 place-items-center overflow-hidden bg-muted text-muted-foreground',
        gallery ? 'aspect-[4/3] w-full rounded-t-xl' : 'size-12 rounded-md',
        className
      )}
    >
      {image ? (
        <img
          src={image}
          alt=""
          className="size-full object-contain"
          onError={() => setImage(null)}
        />
      ) : (
        <Package aria-hidden="true" className={gallery ? 'size-6' : 'size-4'} />
      )}
    </span>
  )
}
