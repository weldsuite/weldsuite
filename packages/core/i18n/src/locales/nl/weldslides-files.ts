/**
 * WeldSlides bestanden: presentaties downloaden en exporteren (PowerPoint, PDF, afbeeldingen, video) en PowerPoint- en OpenDocument-bestanden importeren.
 */
import type { weldslidesFiles as en } from '../en/weldslides-files';

export const weldslidesFiles: typeof en = {
  export: {
    title: 'Exporteren',
    description: 'Download {name} als pdf, als afbeeldingen of als video.',
    format: 'Indeling',
    formats: {
      pdf: 'PDF',
      png: 'PNG',
      jpeg: 'JPEG',
      mp4: 'Video',
    },
    layout: 'Opmaak',
    layouts: {
      slides: 'Dia’s',
      notes: 'Notitiepagina’s',
      handouts: 'Hand-outs',
    },
    perPage: 'Dia’s per pagina',
    paper: 'Papierformaat',
    papers: {
      a4: 'A4',
      letter: 'Letter',
    },
    includeHidden: 'Verborgen dia’s meenemen',
    slides: 'Dia’s',
    scopes: {
      current: 'Huidige dia',
      all: 'Alle dia’s (.zip)',
    },
    size: 'Formaat',
    sizes: {
      small: 'Klein',
      medium: 'Middel',
      large: 'Groot',
    },
    sizeOption: '{label} ({width} × {height})',
    quality: 'Kwaliteit',
    qualities: {
      '720p': 'HD (720p)',
      '1080p': 'Full HD (1080p)',
      '2160p': '4K (2160p)',
    },
    secondsPerSlide: 'Seconden per dia',
    secondsHint: 'Dia’s met een eigen tijd houden die. Animaties worden niet afgespeeld; elke dia staat er volledig.',
    export: 'Exporteren',
    cancel: 'Annuleren',
    close: 'Sluiten',
    makingPdf: 'De pdf wordt gemaakt…',
    makingPictures: 'De afbeeldingen worden gemaakt…',
    makingPicture: 'De afbeelding wordt gemaakt…',
    makingVideo: 'De video wordt gemaakt…',
    progress: 'Voortgang van de export',
    done: '{name} gedownload',
    failed: 'Het exporteren is mislukt',
    cancelled: 'Export geannuleerd',
    noSlides: 'Er zijn geen dia’s om te exporteren.',
    noVideoCodec: 'Deze browser kan geen MP4-video maken. Probeer een recente versie van Chrome, Edge of Safari.',
  },
};
