import { useState, type ComponentProps } from 'react'

export default function NewsPhoto({ src, alt = '', onLoad, ...props }: ComponentProps<'img'>) {
  const [loaded, setLoaded] = useState<string>()
  return <img {...props} key={src} src={src} alt={alt} data-news-photo data-loaded={loaded === src}
    onLoad={event => {
      setLoaded(src)
      onLoad?.(event)
    }} />
}
