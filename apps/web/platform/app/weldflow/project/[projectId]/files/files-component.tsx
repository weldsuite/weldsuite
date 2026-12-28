
import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { useI18n } from "@/lib/i18n/provider";
import { isToday, isYesterday, isThisWeek, isThisMonth, subMonths, isAfter } from "date-fns";
import { formatLocalized as format } from "@/lib/i18n/date-locale";
import "./files-table.css";
import { useProjectPermissions } from "@/app/weldflow/contexts/project-permission-context";
import { Button } from "@weldsuite/ui/components/button";
import { Input } from "@weldsuite/ui/components/input";
import { Badge } from "@weldsuite/ui/components/badge";
import { Label } from "@weldsuite/ui/components/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@weldsuite/ui/components/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@weldsuite/ui/components/dialog";
import {
  Download,
  EllipsisVertical,
  Trash2,
  FileText,
  File,
  Upload,
  FileImage,
  FileVideo,
  FileAudio,
  FileCode,
  FileArchive,
  Loader2,
  X,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  FolderInput,
  ChevronRight,
  Home,
  Share2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { filesApi } from "@/app/weldflow/lib/api-client";
import type { FileResponse } from "@/lib/api/legacy-types";
import { EntityList, EmptyStateIllustration, type HeaderColumn, type FilterConfig, type GroupConfig, type ActiveFilter } from "@/components/entity-list";
import {
  findFileNameConflict,
  type NameConflictChoice,
  type NamedFolderEntry,
} from "./file-name-conflict";

interface FilesComponentProps {
  projectId: string;
  initialFiles: FileResponse[];
}

const getFileIcon = (contentType: string | undefined | null) => {
  if (!contentType) return File;
  if (contentType.startsWith('image/')) return FileImage;
  if (contentType.startsWith('video/')) return FileVideo;
  if (contentType.startsWith('audio/')) return FileAudio;
  if (contentType.includes('zip') || contentType.includes('rar') || contentType.includes('7z')) return FileArchive;
  if (contentType.includes('javascript') || contentType.includes('json') || contentType.includes('xml') || contentType.includes('sql')) return FileCode;
  if (contentType.includes('pdf') || contentType.includes('document') || contentType.includes('word') || contentType.includes('excel') || contentType.includes('powerpoint')) return FileText;
  return File;
};

const getFileType = (contentType: string | undefined | null, isFolder?: boolean): string => {
  if (isFolder) return 'folder';
  if (!contentType) return 'other';
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';
  if (contentType.includes('zip') || contentType.includes('rar') || contentType.includes('7z')) return 'archive';
  if (contentType.includes('pdf')) return 'pdf';
  if (contentType.includes('document') || contentType.includes('word')) return 'document';
  if (contentType.includes('excel') || contentType.includes('spreadsheet')) return 'spreadsheet';
  return 'other';
};

const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i];
};

const formatDate = (dateString: string): string => {
  const date = new Date(dateString);
  return format(date, 'MMM d, yyyy');
};

interface ExtendedFile extends FileResponse {
  fileType: string;
  isFolder: boolean;
  parentId: string | null;
  /** Shown to the client in the project portal. */
  clientVisible?: boolean;
}

function normalizeFile(raw: Record<string, unknown>): ExtendedFile {
  const isFolder = Boolean(raw.isFolder) || raw.fileType === 'folder';
  const contentType = isFolder
    ? 'inode/directory'
    : ((raw.contentType as string | undefined) ?? (raw.mimeType as string | undefined) ?? '');
  const size = (raw.size as number | undefined) ?? (raw.fileSize as number | undefined) ?? 0;
  return {
    ...raw,
    contentType,
    size,
    isFolder,
    parentId: (raw.parentId as string | null | undefined) ?? null,
    fileType: getFileType(contentType, isFolder),
  } as ExtendedFile;
}

/** PUT `file` to a pre-signed URL, reporting percentage progress; resolves with the ETag (or ''). */
function putFileToUrl(uploadUrl: string, file: File, onProgress: (percent: number) => void): Promise<string> {
  const xhr = new XMLHttpRequest();
  xhr.upload.addEventListener('progress', (e) => {
    if (e.lengthComputable) {
      onProgress(Math.round((e.loaded / e.total) * 100));
    }
  });

  return new Promise<string>((resolve, reject) => {
    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader('ETag');
        resolve(etag || '');
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    });
    xhr.addEventListener('error', () => reject(new Error('Upload failed')));
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.send(file);
  });
}

type FilesTranslations = ReturnType<typeof useI18n>['t'];

function buildEmptyState({ t, isInFolder, canWrite, onUpload, onNewFolder }: {
  t: FilesTranslations;
  isInFolder: boolean;
  canWrite: boolean;
  onUpload: () => void;
  onNewFolder: () => void;
}) {
  let description: string;
  if (isInFolder) {
    description = canWrite ? t.projects.files.emptyFolderDescCanWrite : t.projects.files.emptyFolderDescViewer;
  } else {
    description = canWrite ? t.projects.files.noFilesDescCanWrite : t.projects.files.noFilesDescViewer;
  }

  return {
    icon: (
      <EmptyStateIllustration>
        <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M20 30C20 27.8 21.8 26 24 26H48L54 34H96C98.2 34 100 35.8 100 38V92C100 94.2 98.2 96 96 96H24C21.8 96 20 94.2 20 92V30Z" className="fill-white dark:fill-white/[0.03]" />
          <path d="M20 30C20 27.8 21.8 26 24 26H48L54 34H20V30Z" className="fill-gray-50 dark:fill-white/[0.06]" />
          <path d="M20 30C20 27.8 21.8 26 24 26H48L54 34H96C98.2 34 100 35.8 100 38V92C100 94.2 98.2 96 96 96H24C21.8 96 20 94.2 20 92V30Z" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
        </svg>
      </EmptyStateIllustration>
    ),
    title: isInFolder ? t.projects.files.emptyFolderTitle : t.projects.files.noFilesTitle,
    description,
    action: canWrite ? {
      label: t.projects.files.uploadFileBtn,
      onClick: onUpload,
    } : undefined,
    secondaryAction: canWrite ? {
      label: t.projects.files.newFolderBtn,
      onClick: onNewFolder,
    } : undefined,
  };
}

function UploadProgressBanner({ uploadProgress }: Readonly<{ uploadProgress: Record<string, number> }>) {
  const { t } = useI18n();
  const uploadCount = Object.keys(uploadProgress).length;
  if (uploadCount === 0) return null;

  return (
    <div className="border-b">
      <div className="px-4 py-3 space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          <span>{uploadCount > 1
            ? t.projects.files.uploadingFilesPlural.replace('{n}', String(uploadCount))
            : t.projects.files.uploadingFileSingular.replace('{n}', String(uploadCount))
          }</span>
        </div>
        {Object.entries(uploadProgress).map(([fileId, progress]) => (
          <div key={fileId} className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-md bg-muted flex items-center justify-center flex-shrink-0">
              <Upload className="h-3.5 w-3.5 text-muted-foreground" />
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-sm truncate max-w-[300px]">{fileId.split('-')[0]}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{progress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-300 ease-out"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PreviewMedia({ file, url }: Readonly<{ file: ExtendedFile; url: string }>) {
  return (
    <>
      {file.contentType.startsWith('image/') && (
        <img
          src={url}
          alt={file.fileName}
          className="max-w-[90vw] max-h-[85vh] object-contain rounded-lg"
        />
      )}
      {file.contentType.startsWith('video/') && (
        <video
          src={url}
          controls
          autoPlay
          className="max-w-[90vw] max-h-[85vh] rounded-lg"
        />
      )}
      {file.contentType.startsWith('audio/') && (
        <div className="bg-white dark:bg-background p-8 rounded-lg flex flex-col items-center gap-4">
          <FileAudio className="h-16 w-16 text-gray-400" />
          <p className="text-sm font-medium">{file.fileName}</p>
          <audio src={url} controls autoPlay className="w-[400px]" />
        </div>
      )}
      {file.contentType === 'application/pdf' && (
        <iframe
          src={url}
          className="w-[90vw] h-[85vh] rounded-lg bg-white"
          title={file.fileName}
        />
      )}
    </>
  );
}

function FilePreviewOverlay({ file, url, loading, onClose, onDownload }: Readonly<{
  file: ExtendedFile;
  url: string | null;
  loading: boolean;
  onClose: () => void;
  onDownload: (file: ExtendedFile) => void;
}>) {
  const { t } = useI18n();
  const Icon = getFileIcon(file.contentType);

  let content: React.ReactNode = null;
  if (loading) {
    content = (
      <div className="flex flex-col items-center gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-white" />
        <p className="text-sm text-white/70">{t.projects.files.loadingPreview}</p>
      </div>
    );
  } else if (url) {
    content = <PreviewMedia file={file} url={url} />;
  }

  return (
    <dialog
      open
      aria-modal="true"
      aria-label={file.fileName}
      className="fixed inset-0 z-50 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-black/80 p-0 text-inherit"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t.common.actions.close}
        className="absolute inset-0 h-full w-full cursor-default outline-none"
        onClick={onClose}
      />
      <div className="pointer-events-none absolute top-0 left-0 right-0 flex items-center justify-between px-4 py-3 z-10">
        <div className="pointer-events-auto flex items-center gap-3 min-w-0">
          <div className="flex-shrink-0 flex items-center justify-center h-8 w-8 rounded-lg bg-white/10">
            <Icon className="h-4 w-4 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-white truncate">{file.fileName}</p>
            <p className="text-xs text-white/60">{formatFileSize(file.size)}</p>
          </div>
        </div>
        <div className="pointer-events-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 text-white hover:bg-white/10 hover:text-white"
            onClick={() => onDownload(file)}
          >
            <Download className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 text-white hover:bg-white/10 hover:text-white"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="relative max-w-[90vw] max-h-[85vh] flex items-center justify-center">
        {content}
      </div>
    </dialog>
  );
}

function MoveFileDialog({
  open,
  onOpenChange,
  moveTarget,
  selectedId,
  onSelect,
  destinations,
  folderPathLabel,
  moving,
  onMove,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  moveTarget: ExtendedFile | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  destinations: ExtendedFile[];
  folderPathLabel: (folder: ExtendedFile) => string;
  moving: boolean;
  onMove: () => void;
}>) {
  const { t } = useI18n();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>
            {t.projects.files.moveTitle.replace('{name}', moveTarget?.fileName ?? '')}
          </DialogTitle>
        </DialogHeader>
        <div className="py-2">
          <p className="text-sm text-muted-foreground mb-3">{t.projects.files.moveSelectDestination}</p>
          <div className="border rounded-md max-h-[280px] overflow-y-auto">
            <Button
              variant="ghost"
              onClick={() => onSelect(null)}
              className={cn(
                'w-full flex items-center gap-2.5 px-3 py-2.5 text-sm text-left transition-colors h-auto justify-start rounded-none',
                selectedId === null
                  ? 'bg-accent text-accent-foreground'
                  : 'hover:bg-muted',
              )}
            >
              <Home className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="font-medium">{t.projects.files.moveRoot}</span>
              {moveTarget?.parentId === null && (
                <span className="text-xs text-muted-foreground ml-auto">{t.projects.files.moveCurrent}</span>
              )}
            </Button>

            {destinations.map((folder) => (
              <Button
                key={folder.id}
                variant="ghost"
                onClick={() => onSelect(folder.id)}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3 py-2.5 text-sm text-left transition-colors h-auto justify-start rounded-none',
                  selectedId === folder.id
                    ? 'bg-accent text-accent-foreground'
                    : 'hover:bg-muted',
                )}
              >
                {selectedId === folder.id ? (
                  <FolderOpen className="h-4 w-4 text-amber-500 shrink-0" />
                ) : (
                  <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                )}
                <span className="truncate">{folderPathLabel(folder)}</span>
                {moveTarget?.parentId === folder.id && (
                  <span className="text-xs text-muted-foreground ml-auto">{t.projects.files.moveCurrent}</span>
                )}
              </Button>
            ))}

            {destinations.length === 0 && (
              <div className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t.projects.files.moveNoFolders}
              </div>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={moving}>
            {t.projects.files.cancel}
          </Button>
          <Button
            onClick={onMove}
            disabled={moving || selectedId === (moveTarget?.parentId ?? null)}
          >
            {moving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
            {t.projects.files.moveHere}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function FilesComponent({ projectId, initialFiles }: Readonly<FilesComponentProps>) {
  const { t } = useI18n();
  const { canWrite } = useProjectPermissions();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileRequestSequence = useRef(0);
  const folderRequestSequence = useRef(0);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [breadcrumb, setBreadcrumb] = useState<{ id: string; name: string }[]>([]);
  const [files, setFiles] = useState<ExtendedFile[]>(
    initialFiles.map((f) => normalizeFile(f as unknown as Record<string, unknown>))
  );
  const [allFolders, setAllFolders] = useState<ExtendedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [isDragging, setIsDragging] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [fileToDelete, setFileToDelete] = useState<ExtendedFile | null>(null);
  const [previewFile, setPreviewFile] = useState<ExtendedFile | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ExtendedFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  const [moveOpen, setMoveOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<ExtendedFile | null>(null);
  const [moveSelectedId, setMoveSelectedId] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);

  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const [conflictFileName, setConflictFileName] = useState<string | null>(null);
  const conflictResolverRef = useRef<((choice: NameConflictChoice) => void) | null>(null);

  useEffect(() => {
    if (!previewFile) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setPreviewFile(null); setPreviewUrl(null); }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewFile]);

  const loadFiles = useCallback(async (folderId: string | null = currentFolderId) => {
    const requestSequence = ++fileRequestSequence.current;
    try {
      const result = await filesApi.list(projectId, {
        limit: 500,
        parentId: folderId,
      });

      if (result.success && result.data && requestSequence === fileRequestSequence.current) {
        const rows: Record<string, unknown>[] = Array.isArray(result.data) ? result.data : (result.data.items ?? []);
        setFiles(rows.map(normalizeFile));
      }
    } catch (error) {
      console.error('Failed to load files:', error);
    }
  }, [projectId, currentFolderId]);

  const loadAllFolders = useCallback(async () => {
    const requestSequence = ++folderRequestSequence.current;
    try {
      const result = await filesApi.list(projectId, {
        limit: 500,
        all: true,
        foldersOnly: true,
      });
      if (result.success && result.data && requestSequence === folderRequestSequence.current) {
        const rows: Record<string, unknown>[] = Array.isArray(result.data) ? result.data : (result.data.items ?? []);
        setAllFolders(rows.map(normalizeFile).filter((f) => f.isFolder));
      }
    } catch (error) {
      console.error('Failed to load folders:', error);
    }
  }, [projectId]);

  // Initial load scoped to root (page may have passed a flat legacy list).
  useEffect(() => {
    setCurrentFolderId(null);
    setBreadcrumb([]);
    void loadFiles(null);
    void loadAllFolders();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remount navigation when project changes
  }, [projectId]);

  const navigateToFolder = useCallback(async (folder: ExtendedFile | null) => {
    if (!folder) {
      setCurrentFolderId(null);
      setBreadcrumb([]);
      await loadFiles(null);
      return;
    }
    setCurrentFolderId(folder.id);
    setBreadcrumb((prev) => {
      const idx = prev.findIndex((b) => b.id === folder.id);
      if (idx >= 0) return prev.slice(0, idx + 1);
      return [...prev, { id: folder.id, name: folder.fileName }];
    });
    await loadFiles(folder.id);
  }, [loadFiles]);

  const navigateToBreadcrumb = useCallback(async (index: number) => {
    if (index < 0) {
      await navigateToFolder(null);
      return;
    }
    const crumb = breadcrumb[index];
    if (!crumb) return;
    setCurrentFolderId(crumb.id);
    setBreadcrumb((prev) => prev.slice(0, index + 1));
    await loadFiles(crumb.id);
  }, [breadcrumb, loadFiles, navigateToFolder]);

  const askNameConflict = useCallback((fileName: string): Promise<NameConflictChoice> => {
    return new Promise((resolve) => {
      conflictResolverRef.current = resolve;
      setConflictFileName(fileName);
      setConflictDialogOpen(true);
    });
  }, []);

  const resolveNameConflict = useCallback((choice: NameConflictChoice) => {
    setConflictDialogOpen(false);
    setConflictFileName(null);
    const resolve = conflictResolverRef.current;
    conflictResolverRef.current = null;
    resolve?.(choice);
  }, []);

  const clearUploadProgress = (fileId: string) => {
    setUploadProgress(prev => {
      const newProgress = { ...prev };
      delete newProgress[fileId];
      return newProgress;
    });
  };

  /**
   * Upload one file. Resolves without uploading when the user cancels a name conflict or a
   * step reports failure (after toasting); throws on unexpected errors.
   */
  const uploadSingleFile = async (
    file: File,
    fileId: string,
    folderEntries: NamedFolderEntry[],
    uploadedFiles: string[],
  ): Promise<void> => {
    const existing = findFileNameConflict(file.name, folderEntries);
    let replaceFileId: string | undefined;

    if (existing) {
      const choice = await askNameConflict(file.name);
      if (choice === 'cancel') {
        return;
      }
      if (choice === 'replace') {
        replaceFileId = existing.id;
      }
    }

    const urlResult = await filesApi.generateUploadUrl(projectId, {
      fileName: file.name,
      contentType: file.type,
      fileSize: file.size,
      folder: 'projects',
    });

    if (!urlResult.success || !urlResult.data) {
      toast.error(t.projects.files.failedToPrepareUpload.replace('{name}', file.name));
      return;
    }

    const { uploadUrl, fileKey, uploadToken } = urlResult.data;
    setUploadProgress(prev => ({ ...prev, [fileId]: 0 }));

    const etag = await putFileToUrl(uploadUrl, file, (percentComplete) => {
      setUploadProgress(prev => ({ ...prev, [fileId]: percentComplete }));
    });

    const confirmResult = await filesApi.confirmUpload(projectId, {
      uploadToken,
      fileKey,
      etag: etag || undefined,
      parentId: currentFolderId,
      replaceFileId,
    });

    if (!confirmResult.success) {
      toast.error(t.projects.files.failedToFinalizeUpload.replace('{name}', file.name));
      return;
    }

    uploadedFiles.push(file.name);
    toast.success(
      (replaceFileId
        ? t.projects.files.fileReplacedSuccessfully
        : t.projects.files.fileUploadedSuccessfully
      ).replace('{name}', file.name),
    );

    // When replacing, the name is unchanged so the local conflict set keeps the same id.
    if (!replaceFileId) {
      folderEntries.push({
        id: (confirmResult.data as { id?: string } | undefined)?.id ?? `pending-${fileId}`,
        fileName: file.name,
        isFolder: false,
      });
    }

    clearUploadProgress(fileId);
  };

  const handleFileUpload = async (selectedFiles: FileList | null) => {
    if (!selectedFiles || selectedFiles.length === 0) return;

    setUploading(true);
    const uploadedFiles: string[] = [];
    // Track names in this folder across the batch so later files see earlier uploads.
    const folderEntries: NamedFolderEntry[] = files.map((f) => ({
      id: f.id,
      fileName: f.fileName,
      isFolder: f.isFolder,
    }));

    try {
      for (const file of selectedFiles) {
        const fileId = `${file.name}-${Date.now()}`;

        try {
          await uploadSingleFile(file, fileId, folderEntries, uploadedFiles);
        } catch (error) {
          console.error(`Failed to upload ${file.name}:`, error);
          toast.error(t.projects.files.failedToUpload.replace('{name}', file.name));
          clearUploadProgress(fileId);
        }
      }

      if (uploadedFiles.length > 0) {
        await loadFiles(currentFolderId);
      }
    } catch (error) {
      console.error('Failed to upload files:', error);
      toast.error(t.projects.files.failedToUploadFiles);
    } finally {
      setUploading(false);
      setUploadProgress({});
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const droppedFiles = e.dataTransfer.files;
    await handleFileUpload(droppedFiles);
  };

  const handleDownload = useCallback(async (file: ExtendedFile) => {
    try {
      const result = await filesApi.get(projectId, file.id);
      if (result.success && result.data?.url) {
        window.open(result.data.url, '_blank');
        toast.success(t.projects.files.downloadingFile);
      } else {
        toast.error(result.error || t.projects.files.failedToGetDownloadUrl);
      }
    } catch (error) {
      console.error('Failed to download file:', error);
      toast.error(t.projects.files.failedToDownloadFile);
    }
  }, [projectId, t]);

  const handlePreview = useCallback(async (file: ExtendedFile) => {
    setPreviewFile(file);
    setPreviewUrl(null);
    setPreviewLoading(true);
    try {
      const result = await filesApi.get(projectId, file.id);
      if (result.success && result.data) {
        setPreviewUrl(result.data.url);
      } else {
        toast.error(t.projects.files.failedToLoadPreview);
        setPreviewFile(null);
      }
    } catch (error) {
      console.error('Failed to load preview:', error);
      toast.error(t.projects.files.failedToLoadPreview);
      setPreviewFile(null);
    } finally {
      setPreviewLoading(false);
    }
  }, [projectId, t]);

  const canPreview = (contentType: string | undefined | null): boolean => {
    if (!contentType) return false;
    return (
      contentType.startsWith('image/') ||
      contentType.startsWith('video/') ||
      contentType.startsWith('audio/') ||
      contentType === 'application/pdf'
    );
  };

  const handleDelete = async () => {
    if (!fileToDelete) return;
    setDeleting(true);

    try {
      const result = await filesApi.delete(projectId, fileToDelete.id);
      if (result.success) {
        toast.success(
          fileToDelete.isFolder
            ? t.projects.files.folderDeletedSuccessfully
            : t.projects.files.fileDeletedSuccessfully,
        );
        setDeleteDialogOpen(false);
        setFileToDelete(null);
        setFiles(prev => prev.filter(f => f.id !== fileToDelete.id));
        if (fileToDelete.isFolder) {
          void loadAllFolders();
        }
      } else {
        toast.error(result.error || t.projects.files.failedToDeleteFile);
      }
    } catch (error) {
      console.error('Failed to delete file:', error);
      toast.error(t.projects.files.failedToDeleteFile);
    } finally {
      setDeleting(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const result = await filesApi.createFolder(projectId, {
        name: newFolderName.trim(),
        parentId: currentFolderId,
      });
      if (result.success) {
        toast.success(t.projects.files.folderCreated);
        setCreateFolderOpen(false);
        setNewFolderName('');
        await loadFiles(currentFolderId);
        await loadAllFolders();
      } else {
        toast.error(result.error || t.projects.files.failedToCreateFolder);
      }
    } catch (error) {
      console.error('Failed to create folder:', error);
      toast.error(t.projects.files.failedToCreateFolder);
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    setRenaming(true);
    try {
      const result = await filesApi.update(projectId, renameTarget.id, {
        fileName: renameValue.trim(),
      });
      if (result.success) {
        toast.success(t.projects.files.renamedSuccessfully);
        setRenameOpen(false);
        setRenameTarget(null);
        await loadFiles(currentFolderId);
        if (renameTarget.isFolder) {
          setBreadcrumb((prev) =>
            prev.map((b) => (b.id === renameTarget.id ? { ...b, name: renameValue.trim() } : b)),
          );
          await loadAllFolders();
        }
      } else {
        toast.error(result.error || t.projects.files.failedToRename);
      }
    } catch (error) {
      console.error('Failed to rename:', error);
      toast.error(t.projects.files.failedToRename);
    } finally {
      setRenaming(false);
    }
  };

  const handleToggleClientVisible = useCallback(async (file: ExtendedFile) => {
    const next = !file.clientVisible;
    const apply = (value: boolean) =>
      setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, clientVisible: value } : f)));
    // Optimistic: the badge flips at once and rolls back if the server refuses.
    apply(next);
    try {
      const result = await filesApi.update(projectId, file.id, { clientVisible: next });
      if (result.success) {
        toast.success(next ? t.projectPortal.share.sharedToast : t.projectPortal.share.unsharedToast);
      } else {
        apply(!next);
        toast.error(t.projectPortal.share.failedToast);
      }
    } catch (error) {
      console.error("Failed to change client visibility:", error);
      apply(!next);
      toast.error(t.projectPortal.share.failedToast);
    }
  }, [projectId, t]);

  const handleMove = async () => {
    if (!moveTarget) return;
    setMoving(true);
    try {
      const result = await filesApi.update(projectId, moveTarget.id, {
        parentId: moveSelectedId,
      });
      if (result.success) {
        toast.success(t.projects.files.movedSuccessfully);
        setMoveOpen(false);
        setMoveTarget(null);
        await loadFiles(currentFolderId);
        if (moveTarget.isFolder) await loadAllFolders();
      } else {
        toast.error(result.error || t.projects.files.failedToMove);
      }
    } catch (error) {
      console.error('Failed to move:', error);
      toast.error(t.projects.files.failedToMove);
    } finally {
      setMoving(false);
    }
  };

  /** Folders eligible as move destinations (exclude self + descendants). */
  const moveDestinations = useMemo(() => {
    if (!moveTarget) return allFolders;
    if (!moveTarget.isFolder) return allFolders;
    const blocked = new Set<string>([moveTarget.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const f of allFolders) {
        if (f.parentId && blocked.has(f.parentId) && !blocked.has(f.id)) {
          blocked.add(f.id);
          grew = true;
        }
      }
    }
    return allFolders.filter((f) => !blocked.has(f.id));
  }, [allFolders, moveTarget]);

  const folderPathLabel = useCallback((folder: ExtendedFile) => {
    const byId = new Map(allFolders.map((f) => [f.id, f]));
    const parts: string[] = [folder.fileName];
    let current = folder.parentId;
    const seen = new Set<string>([folder.id]);
    while (current && !seen.has(current)) {
      seen.add(current);
      const parent = byId.get(current);
      if (!parent) break;
      parts.unshift(parent.fileName);
      current = parent.parentId;
    }
    return parts.join(t.projects.files.folderPathSeparator);
  }, [allFolders, t]);

  const activateRow = useCallback((file: ExtendedFile) => {
    if (file.isFolder) {
      void navigateToFolder(file);
    } else if (canPreview(file.contentType)) {
      void handlePreview(file);
    } else {
      void handleDownload(file);
    }
  }, [handleDownload, handlePreview, navigateToFolder]);

  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'fileType',
      label: t.projects.files.filterType,
      options: [
        { value: 'folder', label: t.projects.files.groupFolders },
        { value: 'image', label: t.projects.files.filterImages },
        { value: 'video', label: t.projects.files.filterVideos },
        { value: 'audio', label: t.projects.files.filterAudio },
        { value: 'pdf', label: t.projects.files.filterPdfs },
        { value: 'document', label: t.projects.files.filterDocuments },
        { value: 'spreadsheet', label: t.projects.files.filterSpreadsheets },
        { value: 'archive', label: t.projects.files.filterArchives },
        { value: 'other', label: t.projects.files.filterOther },
      ],
    },
  ], [t]);

  const groupConfigs: GroupConfig<ExtendedFile>[] = useMemo(() => {
    const now = new Date();
    const oneMonthAgo = subMonths(now, 1);
    const threeMonthsAgo = subMonths(now, 3);

    return [
      {
        id: 'folders',
        label: t.projects.files.groupFolders,
        filter: (f) => f.isFolder,
        sortOrder: -1,
      },
      {
        id: 'today',
        label: t.projects.files.groupToday,
        filter: (f) => !f.isFolder && isToday(new Date(f.createdAt)),
        sortOrder: 0,
      },
      {
        id: 'yesterday',
        label: t.projects.files.groupYesterday,
        filter: (f) => !f.isFolder && isYesterday(new Date(f.createdAt)),
        sortOrder: 1,
      },
      {
        id: 'this-week',
        label: t.projects.files.groupThisWeek,
        filter: (f) => {
          if (f.isFolder) return false;
          const d = new Date(f.createdAt);
          return isThisWeek(d, { weekStartsOn: 1 }) && !isToday(d) && !isYesterday(d);
        },
        sortOrder: 2,
      },
      {
        id: 'this-month',
        label: t.projects.files.groupThisMonth,
        filter: (f) => {
          if (f.isFolder) return false;
          const d = new Date(f.createdAt);
          return isThisMonth(d) && !isThisWeek(d, { weekStartsOn: 1 });
        },
        sortOrder: 3,
      },
      {
        id: 'last-month',
        label: t.projects.files.groupLastMonth,
        filter: (f) => {
          if (f.isFolder) return false;
          const d = new Date(f.createdAt);
          return !isThisMonth(d) && isAfter(d, oneMonthAgo);
        },
        sortOrder: 4,
      },
      {
        id: 'last-3-months',
        label: t.projects.files.groupLast3Months,
        filter: (f) => {
          if (f.isFolder) return false;
          const d = new Date(f.createdAt);
          return !isAfter(d, oneMonthAgo) && isAfter(d, threeMonthsAgo);
        },
        sortOrder: 5,
      },
      {
        id: 'older',
        label: t.projects.files.groupOlder,
        filter: (f) => !f.isFolder && !isAfter(new Date(f.createdAt), threeMonthsAgo),
        sortOrder: 6,
      },
    ];
  }, [t]);

  const applyFilters = useCallback((items: ExtendedFile[], filters: ActiveFilter[]) => {
    let result = items;
    filters.forEach(filter => {
      if (!filter.operator || !filter.value) return;
      if (filter.field === 'fileType') {
        result = filter.operator === 'is'
          ? result.filter(f => f.fileType === filter.value)
          : result.filter(f => f.fileType !== filter.value);
      }
    });
    return result;
  }, []);

  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'name', header: t.projects.files.columnName, width: 'flex-1 min-w-[250px] max-md:min-w-0' },
    { id: 'size', header: t.projects.files.columnSize, width: 'w-[100px] max-md:hidden' },
    // 40px wider than the cell: the rows end in two buttons, the heading row leaves room for one.
    { id: 'uploaded', header: t.projects.files.columnUploaded, width: 'w-[160px] shrink-0' },
  ], [t]);

  const openRename = (file: ExtendedFile) => {
    setRenameTarget(file);
    setRenameValue(file.fileName);
    setRenameOpen(true);
  };

  const openMove = (file: ExtendedFile) => {
    setMoveTarget(file);
    setMoveSelectedId(file.parentId);
    setMoveOpen(true);
    void loadAllFolders();
  };

  const renderRow = useCallback((file: ExtendedFile) => {
    const Icon = file.isFolder ? Folder : getFileIcon(file.contentType);

    return (
      <div
        key={file.id}
        className="relative flex items-center gap-4 px-4 py-3 hover:bg-gray-50 dark:hover:bg-secondary/50 cursor-pointer border-b border-gray-200/70 dark:border-border group"
      >
        <button
          type="button"
          className="flex-1 min-w-[250px] max-md:min-w-0 flex items-center gap-3 text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary/50"
          onClick={() => activateRow(file)}
        >
          <span className={cn(
            "flex-shrink-0 flex items-center justify-center h-9 w-9 rounded-lg",
            file.isFolder ? "bg-amber-50 dark:bg-amber-500/10" : "bg-gray-100 dark:bg-secondary",
          )}>
            <Icon className={cn("h-4 w-4", file.isFolder ? "text-amber-600 dark:text-amber-400" : "text-gray-500")} />
          </span>
          <span className="block min-w-0">
            <span className="block text-sm font-medium text-gray-900 dark:text-foreground truncate">{file.fileName}</span>
            {file.description && (
              <span className="block text-xs text-gray-500 truncate">{file.description}</span>
            )}
          </span>
          {file.clientVisible && !file.isFolder && (
            <Badge variant="secondary" className="shrink-0">{t.projectPortal.share.sharedBadge}</Badge>
          )}
        </button>

        <div className="w-[100px] whitespace-nowrap max-md:hidden">
          <span className="text-sm text-gray-500">
            {file.isFolder ? t.projects.files.folderSizePlaceholder : formatFileSize(file.size)}
          </span>
        </div>

        <div className="w-[120px] shrink-0 whitespace-nowrap">
          <span className="text-sm tabular-nums">{formatDate(file.createdAt)}</span>
        </div>

        <div className="relative z-10 w-[80px] shrink-0 max-md:w-auto flex justify-end gap-1">
          {!file.isFolder && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:hidden"
              aria-label={t.projects.files.downloadMenuItem}
              onClick={() => handleDownload(file)}
            >
              <Download className="h-4 w-4" />
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label={t.projects.raid.detail.moreActions} className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100 data-[state=open]:opacity-100 data-[state=open]:bg-accent">
                <EllipsisVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {file.isFolder ? (
                <DropdownMenuItem onClick={() => void navigateToFolder(file)}>
                  <FolderOpen className="h-3.5 w-3.5 mr-2" />
                  {t.projects.files.openFolder}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => handleDownload(file)}>
                  <Download className="h-3.5 w-3.5 mr-2" />
                  {t.projects.files.downloadMenuItem}
                </DropdownMenuItem>
              )}
              {canWrite && (
                <>
                  <DropdownMenuItem onClick={() => openRename(file)}>
                    <Pencil className="h-3.5 w-3.5 mr-2" />
                    {t.projects.files.renameMenuItem}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openMove(file)}>
                    <FolderInput className="h-3.5 w-3.5 mr-2" />
                    {t.projects.files.moveMenuItem}
                  </DropdownMenuItem>
                  {!file.isFolder && (
                    <DropdownMenuItem onClick={() => void handleToggleClientVisible(file)}>
                      <Share2 className="h-3.5 w-3.5 mr-2" />
                      {file.clientVisible ? t.projectPortal.share.stopSharing : t.projectPortal.share.shareWithClient}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-red-600"
                    onClick={() => {
                      setFileToDelete(file);
                      setDeleteDialogOpen(true);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-2" />
                    {t.projects.files.deleteMenuItem}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    );
  }, [activateRow, canWrite, handleDownload, handleToggleClientVisible, navigateToFolder, t]);

  const isInFolder = currentFolderId !== null;

  return (
    <div
      className="flex flex-col h-full"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <div className="rounded-xl border-2 border-dashed border-primary/40 bg-background p-12 shadow-lg flex flex-col items-center gap-3">
            <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
              <Upload className="h-6 w-6 text-primary" />
            </div>
            <p className="text-base font-medium">{t.projects.files.dropFilesHere}</p>
            <p className="text-sm text-muted-foreground">{t.projects.files.filesWillBeUploaded}</p>
          </div>
        </div>
      )}

      <UploadProgressBanner uploadProgress={uploadProgress} />

      {/* Breadcrumb */}
      <div className="flex items-center gap-1 px-4 pt-4 text-sm text-muted-foreground min-h-[28px]">
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-1 hover:text-foreground transition-colors",
            breadcrumb.length === 0 && "text-foreground font-medium",
          )}
          onClick={() => void navigateToBreadcrumb(-1)}
        >
          <Home className="h-3.5 w-3.5" />
          {t.projects.files.breadcrumbRoot}
        </button>
        {breadcrumb.map((crumb, index) => (
          <span key={crumb.id} className="inline-flex items-center gap-1 min-w-0">
            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
            <button
              type="button"
              className={cn(
                "truncate hover:text-foreground transition-colors max-w-[160px]",
                index === breadcrumb.length - 1 && "text-foreground font-medium",
              )}
              onClick={() => void navigateToBreadcrumb(index)}
            >
              {crumb.name}
            </button>
          </span>
        ))}
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => handleFileUpload(e.target.files)}
      />

      <EntityList<ExtendedFile>
        items={files}
        isLoading={false}
        error={null}
        headerColumns={headerColumns}
        filters={filterConfigs}
        groups={groupConfigs}
        maxFilters={3}
        applyFilters={applyFilters}
        renderRow={renderRow}
        searchPlaceholder={t.projects.files.searchPlaceholder}
        searchFields={['fileName', 'description']}
        topBarClassName="pt-3 pb-2"
        emptyStateClassName="min-h-[calc(100dvh-350px)]"
        actionButtons={canWrite ? (
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={() => setCreateFolderOpen(true)}
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span className="hidden md:inline">{t.projects.files.newFolderBtn}</span>
          </Button>
        ) : undefined}
        createButton={canWrite ? {
          label: uploading ? t.projects.files.uploadingBtn : t.projects.files.uploadFileBtn,
          onClick: () => fileInputRef.current?.click(),
        } : undefined}
        emptyState={buildEmptyState({
          t,
          isInFolder,
          canWrite,
          onUpload: () => fileInputRef.current?.click(),
          onNewFolder: () => setCreateFolderOpen(true),
        })}
        noResultsState={{
          title: t.projects.files.noFilesFilterTitle,
          description: t.projects.files.noFilesFilterDesc,
        }}
      />

      {previewFile && (
        <FilePreviewOverlay
          file={previewFile}
          url={previewUrl}
          loading={previewLoading}
          onClose={() => { setPreviewFile(null); setPreviewUrl(null); }}
          onDownload={handleDownload}
        />
      )}

      {/* Create folder */}
      <Dialog open={createFolderOpen} onOpenChange={setCreateFolderOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleCreateFolder}>
            <DialogHeader>
              <DialogTitle>{t.projects.files.createFolderTitle}</DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <Label htmlFor="folder-name">{t.projects.files.folderNameLabel}</Label>
              <Input
                id="folder-name"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder={t.projects.files.folderNamePlaceholder}
                autoFocus
                className="mt-1.5"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateFolderOpen(false)} disabled={creatingFolder}>
                {t.projects.files.cancel}
              </Button>
              <Button type="submit" disabled={!newFolderName.trim() || creatingFolder}>
                {creatingFolder ? t.projects.files.creatingFolder : t.projects.files.createFolder}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleRename}>
            <DialogHeader>
              <DialogTitle>{t.projects.files.renameTitle}</DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <Label htmlFor="rename-name">{t.projects.files.renameLabel}</Label>
              <Input
                id="rename-name"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                autoFocus
                className="mt-1.5"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenameOpen(false)} disabled={renaming}>
                {t.projects.files.cancel}
              </Button>
              <Button type="submit" disabled={!renameValue.trim() || renaming}>
                {renaming ? t.projects.files.renaming : t.projects.files.renameSave}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Move */}
      <MoveFileDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        moveTarget={moveTarget}
        selectedId={moveSelectedId}
        onSelect={setMoveSelectedId}
        destinations={moveDestinations}
        folderPathLabel={folderPathLabel}
        moving={moving}
        onMove={() => void handleMove()}
      />

      {/* Delete */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {fileToDelete?.isFolder
                ? t.projects.files.deleteFolderTitle
                : t.projects.files.deleteFileTitle}
            </DialogTitle>
            <DialogDescription>
              {(fileToDelete?.isFolder
                ? t.projects.files.deleteFolderConfirm
                : t.projects.files.deleteFileConfirm
              ).replace('{name}', fileToDelete?.fileName ?? '')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)} disabled={deleting}>
              {t.projects.files.cancel}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-0.5 animate-spin" />
                  {t.projects.files.deleting}
                </>
              ) : (
                t.projects.files.deleteMenuItem
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Duplicate name on upload */}
      <Dialog
        open={conflictDialogOpen}
        onOpenChange={(open) => {
          if (!open && conflictResolverRef.current) {
            resolveNameConflict('cancel');
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.projects.files.duplicateFileTitle}</DialogTitle>
            <DialogDescription>
              {t.projects.files.duplicateFileConfirm.replace(
                '{name}',
                conflictFileName ?? '',
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="outline" onClick={() => resolveNameConflict('cancel')}>
              {t.projects.files.cancel}
            </Button>
            <Button variant="secondary" onClick={() => resolveNameConflict('new')}>
              {t.projects.files.uploadAsNew}
            </Button>
            <Button onClick={() => resolveNameConflict('replace')}>
              {t.projects.files.replaceExisting}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
