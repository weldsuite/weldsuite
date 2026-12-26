package com.weldsuite.welddrive.ui

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.graphics.createBitmap
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import coil.compose.AsyncImage
import com.weldsuite.welddrive.DriveFile
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DriveRepository
import com.weldsuite.welddrive.FileCache
import com.weldsuite.welddrive.R
import java.io.File
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.weldsuite.ui.Button
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.PlatformPage
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.platformPagesWork
import org.weldsuite.ui.tagged

/** How the app shows a file itself; the rest opens in another app. */
enum class Viewer {
    IMAGE, PDF, TEXT, MEDIA, NONE;

    companion object {
        fun of(file: DriveFile): Viewer = when {
            DriveLogic.webPath(file) != null || file.mimeType == "image/svg+xml" -> NONE
            DriveLogic.isImage(file) -> IMAGE
            DriveLogic.isPdf(file) -> PDF
            file.mimeType.orEmpty().let { it.startsWith("video/") || it.startsWith("audio/") } -> MEDIA
            DriveLogic.isText(file) -> TEXT
            else -> NONE
        }
    }
}

data class PreviewState(val file: DriveFile? = null, val local: File? = null, val progress: Float = 0f, val error: Throwable? = null)

class PreviewModel(private val repository: DriveRepository, private val files: FileCache, private val id: String, known: DriveFile?) : ViewModel() {
    private val flow = MutableStateFlow(PreviewState(file = known))
    val state: StateFlow<PreviewState> = flow.asStateFlow()
    private var job: Job? = null

    init {
        load()
        // Renamed or starred from here: the bar and the menu follow.
        viewModelScope.launch { repository.changes.drop(1).collect { load() } }
    }

    fun load() {
        job?.cancel()
        flow.update { it.copy(error = null) }
        job = viewModelScope.launch {
            try {
                val file = repository.file(id)
                flow.update { it.copy(file = file) }
                if (Viewer.of(file) != Viewer.NONE) {
                    val local = files.get(file) { part -> flow.update { it.copy(progress = part) } }
                    flow.update { it.copy(local = local) }
                }
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                // In the trash since, or offline after it was opened: what is on screen stays.
                flow.update { if (it.local == null && it.file?.let(DriveLogic::webPath) == null) it.copy(error = exception) else it }
            }
        }
    }
}

@Composable
fun PreviewScreen(drive: Drive, id: String) {
    val model = viewModel { PreviewModel(drive.repository, drive.files, id, drive.opened[id]) }
    val state by model.state.collectAsStateWithLifecycle()
    val file = state.file
    Scaffold(
        topBar = {
            DriveBar(file?.name.orEmpty(), drive.go.back) {
                if (file != null) {
                    BarButton(R.drawable.lucide_user_plus, stringResource(R.string.welddrive_actions_share), "preview-share") { drive.go.share(file) }
                    BarButton(R.drawable.lucide_ellipsis_vertical, stringResource(R.string.welddrive_browser_more_options), "preview-more") {
                        drive.sheet = DriveSheet.Menu(file)
                    }
                }
            }
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize().tagged("preview"), contentAlignment = Alignment.Center) {
            val local = state.local
            val web = file?.let(DriveLogic::webPath)
            when {
                state.error != null -> LoadErrorState(state.error, onRetry = model::load)
                file == null -> CenteredProgress()
                web != null && platformPagesWork() -> EditorPage(drive, web)
                Viewer.of(file) == Viewer.NONE -> Unshowable(drive, file)
                local == null -> Opening(state.progress)
                else -> FileView(drive, file, local)
            }
        }
    }
}

/** An editor without a file of the drive at hand, from a notification. */
@Composable
fun EditorScreen(drive: Drive, path: String) {
    Scaffold(topBar = { DriveBar("", drive.go.back) {} }, contentWindowInsets = WindowInsets(0, 0, 0, 0)) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) { EditorPage(drive, path) }
    }
}

/** WeldSheets, WeldDocs, WeldSlides or WeldBoard, in the app. */
@Composable
private fun EditorPage(drive: Drive, path: String) {
    PlatformPage(
        env = drive.env,
        person = drive.session.person,
        workspace = drive.session.workspace,
        path = path,
        onLeave = drive.go.back,
        onDownload = { drive.saving = DriveFile(id = it.path, name = it.name) to it },
        modifier = Modifier.tagged("editor"),
    )
}

@Composable
private fun Opening(progress: Float) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        if (progress > 0f) CircularProgressIndicator(progress = { progress }) else CircularProgressIndicator()
        Text(stringResource(R.string.welddrive_preview_loading), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A kind this app doesn't show, or a file that is damaged: another app may. */
@Composable
private fun Unshowable(drive: Drive, file: DriveFile) {
    val web = DriveLogic.webPath(file)
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(Tokens.Spacing.xl)) {
        EmptyState(
            if (web != null) file.name else stringResource(R.string.welddrive_preview_unavailable),
            if (web != null) kindLabel(file) else stringResource(R.string.welddrive_preview_unavailable_description),
            icon = { ItemIcon(file, 56.dp) },
        )
        if (web != null) {
            Button({ drive.openWeb(web) }, Modifier.tagged("open-on-web")) { Text(stringResource(R.string.welddrive_preview_open_on_web)) }
        } else {
            Button({ drive.openWith(file) }, Modifier.tagged("open-with")) { Text(stringResource(R.string.welddrive_preview_open_with)) }
            OutlinedButton({ drive.download(file) }, Modifier.padding(top = Tokens.Spacing.s).tagged("preview-download")) {
                Text(stringResource(R.string.welddrive_actions_download))
            }
        }
    }
}

@Composable
private fun FileView(drive: Drive, file: DriveFile, local: File) {
    var broken by remember(local) { mutableStateOf(false) }
    if (broken) {
        Unshowable(drive, file)
        return
    }
    val onBroken = { broken = true }
    when (Viewer.of(file)) {
        Viewer.IMAGE -> ImageView(file.name, local, onBroken)
        Viewer.PDF -> PdfView(drive.env.scope, local, onBroken)
        Viewer.TEXT -> TextView(local, onBroken)
        Viewer.MEDIA -> MediaView(local, onBroken)
        Viewer.NONE -> Unshowable(drive, file)
    }
}

/** Pinch or double tap to look closer. */
@Composable
private fun ImageView(name: String, local: File, onBroken: () -> Unit) {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    AsyncImage(
        model = local,
        contentDescription = name,
        contentScale = ContentScale.Fit,
        onError = { onBroken() },
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(Unit) {
                detectTransformGestures { _, pan, zoom, _ ->
                    scale = (scale * zoom).coerceIn(1f, MAX_ZOOM)
                    offset = limit(offset + pan, scale, size.width, size.height)
                }
            }
            .pointerInput(Unit) {
                detectTapGestures(onDoubleTap = {
                    scale = if (scale > 1f) 1f else DOUBLE_TAP_ZOOM
                    offset = Offset.Zero
                })
            }
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                translationX = offset.x
                translationY = offset.y
            }
            .tagged("preview-image"),
    )
}

private const val MAX_ZOOM = 6f
private const val DOUBLE_TAP_ZOOM = 2.5f

/** Keeps the picture's edge from leaving the screen's. */
private fun limit(offset: Offset, scale: Float, width: Int, height: Int): Offset {
    val x = width * (scale - 1) / 2
    val y = height * (scale - 1) / 2
    return Offset(offset.x.coerceIn(-x, x), offset.y.coerceIn(-y, y))
}

/** A PDF's pages. Android's renderer shows one page at a time and isn't thread safe, hence the lock. */
private class PdfPages(file: File) {
    private val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    private val renderer = try {
        PdfRenderer(descriptor)
    } catch (exception: Exception) {
        // Damaged, or locked with a password.
        descriptor.close()
        throw exception
    }
    private var closed = false
    val count: Int = renderer.pageCount

    /** Width over height, by the first page. */
    val ratio: Float = if (count == 0) 1f else renderer.openPage(0).use { it.width.toFloat() / it.height.coerceAtLeast(1) }

    @Synchronized
    fun render(index: Int, width: Int): Bitmap? {
        if (closed) return null
        return renderer.openPage(index).use { page ->
            val height = (width.toFloat() * page.height / page.width.coerceAtLeast(1)).roundToInt().coerceIn(1, MAX_BITMAP)
            createBitmap(width, height).also {
                it.eraseColor(android.graphics.Color.WHITE)
                page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            }
        }
    }

    @Synchronized
    fun close() {
        if (closed) return
        closed = true
        renderer.close()
    }
}

private const val MAX_BITMAP = 4_096

@Composable
private fun PdfView(scope: CoroutineScope, local: File, onBroken: () -> Unit) {
    var pages by remember(local) { mutableStateOf<PdfPages?>(null) }
    LaunchedEffect(local) {
        val opened = withContext(Dispatchers.IO) { runCatching { PdfPages(local) }.getOrNull() }
        if (opened == null) onBroken() else pages = opened
    }
    DisposableEffect(pages) {
        val shown = pages
        onDispose { if (shown != null) scope.launch(Dispatchers.IO) { shown.close() } }
    }
    val shown = pages
    if (shown == null) {
        CenteredProgress()
        return
    }
    var zoomed by remember { mutableStateOf(false) }
    BoxWithConstraints(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant)) {
        val pageWidth = if (zoomed) maxWidth * 2 else maxWidth
        val pixels = with(LocalDensity.current) { pageWidth.roundToPx() }.coerceIn(1, 2_048)
        Box(Modifier.horizontalScroll(rememberScrollState()).pointerInput(Unit) { detectTapGestures(onDoubleTap = { zoomed = !zoomed }) }) {
            LazyColumn(
                Modifier.width(pageWidth).fillMaxHeight().tagged("preview-pdf"),
                verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            ) {
                items((0 until shown.count).toList(), key = { it }) { index -> PdfPage(shown, index, pixels) }
            }
        }
    }
}

@Composable
private fun PdfPage(pages: PdfPages, index: Int, pixels: Int) {
    val page by produceState<Bitmap?>(null, pages, index, pixels) {
        value = withContext(Dispatchers.IO) { runCatching { pages.render(index, pixels) }.getOrNull() } ?: value
    }
    val label = stringResource(R.string.welddrive_preview_page, index + 1, pages.count)
    val bitmap = page
    if (bitmap == null) {
        Box(Modifier.fillMaxWidth().aspectRatio(pages.ratio).background(Color.White))
    } else {
        Image(bitmap.asImageBitmap(), label, Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth)
    }
}

@Composable
private fun TextView(local: File, onBroken: () -> Unit) {
    val lines by produceState<List<String>?>(null, local) {
        val text = withContext(Dispatchers.IO) {
            runCatching {
                local.inputStream().use { input ->
                    val bytes = ByteArray(DriveLogic.MAX_TEXT_BYTES)
                    var length = 0
                    while (length < bytes.size) {
                        val read = input.read(bytes, length, bytes.size - length)
                        if (read < 0) break
                        length += read
                    }
                    String(bytes, 0, length)
                }
            }.getOrNull()
        }
        if (text == null) onBroken() else value = text.removePrefix("\uFEFF").lines()
    }
    val shown = lines
    if (shown == null) {
        CenteredProgress()
        return
    }
    SelectionContainer {
        LazyColumn(Modifier.fillMaxSize().padding(horizontal = Tokens.Spacing.l).tagged("preview-text")) {
            items(shown) { Text(it, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace) }
            if (local.length() > DriveLogic.MAX_TEXT_BYTES) {
                item {
                    Text(
                        stringResource(R.string.welddrive_preview_text_truncated),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = Tokens.Spacing.l),
                    )
                }
            }
        }
    }
}

/** Video and audio, with the system's own player and controls. */
@Composable
private fun MediaView(local: File, onBroken: () -> Unit) {
    AndroidView(
        factory = { context ->
            VideoView(context).apply {
                val controls = MediaController(context)
                controls.setAnchorView(this)
                setMediaController(controls)
                setOnErrorListener { _, _, _ ->
                    onBroken()
                    true
                }
                setOnPreparedListener {
                    start()
                    controls.show(0)
                }
                setVideoPath(local.path)
            }
        },
        onRelease = { it.stopPlayback() },
        modifier = Modifier.fillMaxWidth().tagged("preview-media"),
    )
}
