import ExpoModulesCore
import Vision
import CoreImage
import ImageIO

/**
 Apple Vision text recognition for Trace.

 Everything here runs on device. The module reads a local file, recognises text,
 and returns bounding boxes in **pixel** coordinates of the source image. It
 never writes a file, never uploads anything, and never retains the image beyond
 the lifetime of the call.

 Coordinate note: Vision reports normalized boxes with the origin at the
 BOTTOM-left. The JavaScript layer expects top-left, so the y axis is flipped
 here rather than in JS — doing it once, next to the source of the convention,
 avoids the classic upside-down-redaction bug.
 */
public class TraceOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TraceOcr")

    Function("isAvailable") { () -> Bool in
      if #available(iOS 13.0, *) { return true }
      return false
    }

    AsyncFunction("recognizeTextAsync") { (uri: String, options: [String: Any], promise: Promise) in
      guard #available(iOS 13.0, *) else {
        promise.reject("E_UNSUPPORTED", "Text recognition requires iOS 13 or later.")
        return
      }

      guard let url = Self.localFileURL(from: uri) else {
        promise.reject("E_BAD_URI", "Only local file URIs are accepted.")
        return
      }

      guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
            let cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        promise.reject("E_DECODE", "The image could not be decoded.")
        return
      }

      let languages = (options["languages"] as? [String]) ?? ["en-US"]
      let level = (options["level"] as? String) ?? "accurate"

      let width = cgImage.width
      let height = cgImage.height

      let request = VNRecognizeTextRequest { request, error in
        if let error = error {
          promise.reject("E_RECOGNITION", error.localizedDescription)
          return
        }

        let observations = (request.results as? [VNRecognizedTextObservation]) ?? []
        var blocks: [[String: Any]] = []
        blocks.reserveCapacity(observations.count)

        for observation in observations {
          guard let candidate = observation.topCandidates(1).first else { continue }
          let text = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
          if text.isEmpty { continue }

          let box = observation.boundingBox
          // Vision: normalized, origin bottom-left. Convert to top-left pixels.
          let pixelX = box.origin.x * CGFloat(width)
          let pixelWidth = box.size.width * CGFloat(width)
          let pixelHeight = box.size.height * CGFloat(height)
          let pixelY = (1.0 - box.origin.y - box.size.height) * CGFloat(height)

          blocks.append([
            "text": text,
            "x": Double(pixelX),
            "y": Double(pixelY),
            "width": Double(pixelWidth),
            "height": Double(pixelHeight),
            "confidence": Double(candidate.confidence)
          ])
        }

        promise.resolve([
          "blocks": blocks,
          "imageWidth": width,
          "imageHeight": height,
          "engine": "apple_vision"
        ])
      }

      request.recognitionLevel = level == "fast" ? .fast : .accurate
      request.recognitionLanguages = languages
      // Trading symbols (XAUUSD, NAS100) are not dictionary words, and language
      // correction actively damages them.
      request.usesLanguageCorrection = false

      if #available(iOS 16.0, *) {
        // Chart axis labels are small; this materially improves price reads.
        request.revision = VNRecognizeTextRequestRevision3
      }

      let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])

      // Vision is synchronous and CPU-bound. Running it on a background queue
      // keeps the capture flow interactive, which is the difference between a
      // 2-second and a 10-second perceived capture.
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          try handler.perform([request])
        } catch {
          promise.reject("E_RECOGNITION", error.localizedDescription)
        }
      }
    }
  }

  /// Accepts `file://…` and bare absolute paths; rejects anything remote.
  private static func localFileURL(from uri: String) -> URL? {
    if uri.hasPrefix("file://") {
      return URL(string: uri)
    }
    if uri.hasPrefix("/") {
      return URL(fileURLWithPath: uri)
    }
    return nil
  }
}
