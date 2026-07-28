package expo.modules.traceocr

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

/**
 * Google ML Kit text recognition for Trace.
 *
 * Runs entirely on device using the bundled Latin model. No image and no
 * recognised text leaves the phone from this module.
 *
 * ML Kit reports bounding boxes in pixels of the image *as decoded*, which is
 * what the JS layer expects — but a photo taken in landscape carries an EXIF
 * rotation that ML Kit applies and BitmapFactory does not. We therefore read
 * the rotation ourselves and report the post-rotation dimensions, so the boxes
 * and the dimensions always describe the same image.
 */
class TraceOcrModule : Module() {

  private class OcrException(message: String, cause: Throwable? = null) :
    CodedException("E_RECOGNITION", message, cause)

  override fun definition() = ModuleDefinition {
    Name("TraceOcr")

    Function("isAvailable") {
      true
    }

    AsyncFunction("recognizeTextAsync") { uri: String, options: Map<String, Any?>, promise: Promise ->
      try {
        val context: Context = appContext.reactContext
          ?: throw OcrException("No Android context is available.")

        val parsed = parseLocalUri(uri)
          ?: throw CodedException("E_BAD_URI", "Only local file URIs are accepted.", null)

        val rotation = readRotationDegrees(context, parsed)
        val (rawWidth, rawHeight) = readDimensions(context, parsed)
          ?: throw CodedException("E_DECODE", "The image could not be decoded.", null)

        // ML Kit rotates the image before recognition, so a 90/270 rotation
        // swaps the reported width and height.
        val swapped = rotation == 90 || rotation == 270
        val imageWidth = if (swapped) rawHeight else rawWidth
        val imageHeight = if (swapped) rawWidth else rawHeight

        val image = InputImage.fromFilePath(context, parsed)
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)

        recognizer.process(image)
          .addOnSuccessListener { visionText ->
            val blocks = mutableListOf<Map<String, Any?>>()

            // Report LINES rather than blocks. A ML Kit "block" can span a whole
            // panel, which would make a redaction region far larger than needed
            // and would merge a label with an unrelated neighbouring value.
            for (block in visionText.textBlocks) {
              for (line in block.lines) {
                val text = line.text.trim()
                if (text.isEmpty()) continue
                val box = line.boundingBox ?: continue

                blocks.add(
                  mapOf(
                    "text" to text,
                    "x" to box.left.toDouble(),
                    "y" to box.top.toDouble(),
                    "width" to box.width().toDouble(),
                    "height" to box.height().toDouble(),
                    // ML Kit exposes per-element confidence; the line value is
                    // the mean of its elements, or null when unavailable.
                    "confidence" to averageConfidence(line)
                  )
                )
              }
            }

            recognizer.close()
            promise.resolve(
              mapOf(
                "blocks" to blocks,
                "imageWidth" to imageWidth,
                "imageHeight" to imageHeight,
                "engine" to "mlkit"
              )
            )
          }
          .addOnFailureListener { error ->
            recognizer.close()
            promise.reject(OcrException(error.message ?: "Text recognition failed.", error))
          }
      } catch (error: CodedException) {
        promise.reject(error)
      } catch (error: Throwable) {
        promise.reject(OcrException(error.message ?: "Text recognition failed.", error))
      }
    }
  }

  private fun averageConfidence(line: com.google.mlkit.vision.text.Text.Line): Double? {
    val values = line.elements.mapNotNull { it.confidence }
    if (values.isEmpty()) return null
    return values.map { it.toDouble() }.average()
  }

  private fun parseLocalUri(uri: String): Uri? = when {
    uri.startsWith("file://") -> Uri.parse(uri)
    uri.startsWith("content://") -> Uri.parse(uri)
    uri.startsWith("/") -> Uri.fromFile(File(uri))
    else -> null
  }

  private fun readDimensions(context: Context, uri: Uri): Pair<Int, Int>? {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    context.contentResolver.openInputStream(uri).use { stream ->
      if (stream == null) return null
      BitmapFactory.decodeStream(stream, null, options)
    }
    if (options.outWidth <= 0 || options.outHeight <= 0) return null
    return options.outWidth to options.outHeight
  }

  private fun readRotationDegrees(context: Context, uri: Uri): Int {
    return try {
      context.contentResolver.openInputStream(uri).use { stream ->
        if (stream == null) return 0
        when (ExifInterface(stream).getAttributeInt(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_NORMAL
        )) {
          ExifInterface.ORIENTATION_ROTATE_90 -> 90
          ExifInterface.ORIENTATION_ROTATE_180 -> 180
          ExifInterface.ORIENTATION_ROTATE_270 -> 270
          else -> 0
        }
      }
    } catch (error: Throwable) {
      0
    }
  }
}
