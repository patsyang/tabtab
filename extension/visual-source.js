// 在已核验的来源文档运行。只返回像素或待授权地址，不修改页面的加载属性。
export async function scan(expected, budget) {
  if (location.href !== expected) return { error: '网页已跳转，请重新选择' };
  const main = document.querySelector('main,[role=main]') || document.body;
  const articles = main.querySelectorAll('article');
  const root = articles.length === 1 ? articles[0] : main;
  const seen = new Set(),
    pictures = [],
    pending = [];
  let failed = 0,
    skipped = 0;
  const jobs = [];
  const demos = [...root.querySelectorAll('[aria-hidden=true], [inert], video, iframe')].filter(node => {
    if (node.closest('nav,aside,footer,[hidden]')) return false;
    const r = node.getBoundingClientRect();
    return r.width >= 220 && r.height >= 100 && r.right > 0 && r.left < innerWidth &&
      node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
  }).filter((node, _, all) => !all.some(parent => parent !== node && parent.contains(node))).length;
  function enqueue(node, raw, image) {
    let url;
    if (raw) {
      try {
        url = new URL(raw, document.baseURI);
      } catch {
        return;
      }
      if (seen.has(url.href) || url.username || url.password) return;
      seen.add(url.href);
    }
    const alt = (
      node.alt ||
      node.getAttribute('aria-label') ||
      node.querySelector('title')?.textContent ||
      ''
    ).trim();
    const label = /https?:|data:|file:/i.test(alt) ? '' : alt.slice(0, 100);
    const rect = node.getBoundingClientRect();
    if (rect.width && rect.height && Math.max(rect.width,rect.height) < 80) return;
    jobs.push({ node, image, url, label, area:rect.width * rect.height });
  }
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (
      el.closest('nav,aside,footer,[hidden],[aria-hidden=true],[role=navigation],.advertisement') ||
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      continue;
    const rect = el.getBoundingClientRect();
    if (el instanceof HTMLImageElement) {
      const lazy = el.dataset.src || el.dataset.lazySrc || el.dataset.original;
      const src = lazy && (!el.naturalWidth || el.naturalWidth < 16) ? lazy : el.currentSrc || el.src;
      if (src)
        enqueue(el, src, el.complete && el.naturalWidth && src === (el.currentSrc || el.src) ? el : null);
      else if (el.srcset) enqueue(el, el.srcset.split(',')[0].trim().split(/\s+/)[0]);
    } else if (Math.max(rect.width, rect.height) >= 140) {
      if (el instanceof HTMLCanvasElement || el instanceof SVGSVGElement) enqueue(el, null, el);
      for (const match of getComputedStyle(el).backgroundImage.matchAll(/url\("([^"]+)"\)/g))
        enqueue(el, match[1]);
    }
  }
  async function read({ node, image, url, label }) {
    if (!budget || pictures.length >= 80) {
      skipped++;
      return;
    }
    if (!image && !['blob:', 'data:'].includes(url.protocol) && url.origin !== location.origin) {
      if (/^https?:$/.test(url.protocol)) pending.push({ src: url.href, label });
      else failed++;
      return;
    }
    try {
      if (image instanceof SVGSVGElement) {
        const copy = node.cloneNode(true);
        const rect = node.getBoundingClientRect();
        copy.setAttribute('width', Math.round(rect.width));
        copy.setAttribute('height', Math.round(rect.height));
        url = new URL(
          'data:image/svg+xml;charset=utf-8,' +
            encodeURIComponent(new XMLSerializer().serializeToString(copy)),
        );
        image = null;
      }
      if (!image) {
        image = new Image();
        image.referrerPolicy = 'no-referrer';
        image.src = url.href;
        await Promise.race([image.decode(), new Promise((_, reject) => setTimeout(reject, 4000))]);
      }
      const w = image.naturalWidth || image.width,
        h = image.naturalHeight || image.height;
      if (!w || !h || Math.max(w, h) < 140) return;
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1600 / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/webp', 0.9);
      canvas.width = 0;
      if (pictures.some((p) => p.data === data)) return;
      if (data.length > budget) {
        skipped++;
        return;
      }
      budget -= data.length;
      pictures.push({ data, label });
    } catch {
      if (url && /^https?:$/.test(url.protocol) && url.origin !== location.origin)
        pending.push({ src: url.href, label });
      else failed++;
    }
  }
  jobs.sort((a,b) => b.area - a.area);
  const deadline = performance.now() + 9000;
  for (let i = 0; i < jobs.length; i += 5) {
    if (performance.now() > deadline) {
      skipped += jobs.length - i;
      break;
    }
    await Promise.all(jobs.slice(i, i + 5).map(read));
  }
  return { pictures, pending, failed, skipped, demos };
}
