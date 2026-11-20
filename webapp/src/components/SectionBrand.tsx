const brands = {
  home: { label: 'NewsSPY', width: 3213, height: 655 },
  global: { label: '全球资讯', width: 3607, height: 505 },
  china: { label: '中国政治', width: 3749, height: 505 },
  taiwan: { label: '台湾政治', width: 3749, height: 509 },
  finance: { label: '中国财经', width: 3809, height: 505 },
  ai: { label: 'AI 动态', width: 3062, height: 505 },
  archive: { label: '新闻仓库', width: 3965, height: 505 },
  analytics: { label: '数读新闻', width: 3965, height: 505 },
}
export type SectionBrandName = keyof typeof brands
export default function SectionBrand({ name }: { name: SectionBrandName }) {
  const brand = brands[name]
  return <img className="section-brand" src={`/brands/${name}.svg`} alt={brand.label} width={brand.width} height={brand.height} />
}
