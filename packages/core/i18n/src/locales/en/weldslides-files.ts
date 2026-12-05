/**
 * WeldSlides files: downloading and exporting decks (PowerPoint, PDF, pictures, video) and importing PowerPoint and OpenDocument files.
 */
export const weldslidesFiles = {
  /** The export dialog: PDF, pictures and video. */
  export: {
    title: 'Export',
    description: 'Download {name} as a PDF, as pictures or as a video.',
    format: 'Format',
    formats: {
      pdf: 'PDF',
      png: 'PNG',
      jpeg: 'JPEG',
      mp4: 'Video',
    },
    layout: 'Layout',
    layouts: {
      slides: 'Slides',
      notes: 'Notes pages',
      handouts: 'Handouts',
    },
    perPage: 'Slides per page',
    paper: 'Paper size',
    papers: {
      a4: 'A4',
      letter: 'Letter',
    },
    includeHidden: 'Include hidden slides',
    slides: 'Slides',
    scopes: {
      current: 'Current slide',
      all: 'All slides (.zip)',
    },
    size: 'Size',
    sizes: {
      small: 'Small',
      medium: 'Medium',
      large: 'Large',
    },
    sizeOption: '{label} ({width} × {height})',
    quality: 'Quality',
    qualities: {
      '720p': 'HD (720p)',
      '1080p': 'Full HD (1080p)',
      '2160p': '4K (2160p)',
    },
    secondsPerSlide: 'Seconds per slide',
    secondsHint: 'Slides with their own timing keep it. Animations are not played; each slide is shown complete.',
    export: 'Export',
    cancel: 'Cancel',
    close: 'Close',
    makingPdf: 'Making the PDF…',
    makingPictures: 'Making the pictures…',
    makingPicture: 'Making the picture…',
    makingVideo: 'Making the video…',
    progress: 'Export progress',
    done: 'Downloaded {name}',
    failed: 'The export failed',
    cancelled: 'Export cancelled',
    noSlides: 'There are no slides to export.',
    noVideoCodec: 'This browser cannot make an MP4 video. Try a recent Chrome, Edge or Safari.',
  },
};
