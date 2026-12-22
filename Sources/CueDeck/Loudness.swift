import AVFoundation
import CMixer
import Foundation
import ObjCSupport
import SwiftUI

/// Loudness normalization: limits, defaults and the measurement of a file.
/// The measured value is turned into a gain in `Cue.normalizationGain`.
enum Loudness {
    static let defaultTarget = -14.0                      // LUFS
    static let targetRange: ClosedRange<Double> = -40 ... -5
    /// Quiet streams are raised by at most this much, so noise stays noise.
    static let maxBoost = 20.0                            // dB
    /// Stored for silent streams and files shorter than 0.4 s; they are left alone.
    static let silent = -100.0

    /// Changes when the file is replaced (e.g. exported again), so it gets measured again.
    static func stamp(of url: URL) -> Double {
        let attributes = try? FileManager.default.attributesOfItem(atPath: url.path)
        return (attributes?[.modificationDate] as? Date)?.timeIntervalSinceReferenceDate ?? 0
    }

    /// Integrated loudness (LUFS) of every audio track over the whole file.
    /// nil if a track can't be read.
    static func measure(url: URL) async -> [Double]? {
        let asset = AVURLAsset(url: url)
        guard let sources = try? await MediaInspector.audioTracks(of: asset), !sources.isEmpty else { return nil }
        var result: [Double] = []
        for source in sources {
            guard let value = measure(asset: asset, source: source) else { return nil }
            result.append(value)
        }
        return result
    }

    private static func measure(asset: AVAsset, source: SourceAudioTrack) -> Double? {
        let rate = 48000.0
        let channels = source.channels
        guard let reader = try? AVAssetReader(asset: asset) else { return nil }
        var output: AVAssetReaderTrackOutput?
        let layouts: [Data?] = source.layoutData == nil ? [nil] : [source.layoutData, nil]
        for layout in layouts {
            let settings = MediaInspector.pcmSettings(channels: channels, layout: layout, rate: rate)
            var candidate: AVAssetReaderTrackOutput?
            let problem = CDCatchException({
                let o = AVAssetReaderTrackOutput(track: source.track, outputSettings: settings)
                o.alwaysCopiesSampleData = false
                if reader.canAdd(o) {
                    reader.add(o)
                    candidate = o
                }
            })
            if problem == nil, let candidate {
                output = candidate
                break
            }
        }
        guard let output, let meter = cm_loudness_create(UInt32(channels), rate) else { return nil }
        defer { cm_loudness_destroy(meter) }
        if CDCatchException({ reader.startReading() }) != nil { return nil }

        var scratch: [Float] = []
        while let sample = output.copyNextSampleBuffer() {
            guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
            let count = CMBlockBufferGetDataLength(block) / MemoryLayout<Float>.size
            if scratch.count < count { scratch = [Float](repeating: 0, count: count) }
            scratch.withUnsafeMutableBytes { raw in
                if let base = raw.baseAddress {
                    _ = CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: count * MemoryLayout<Float>.size,
                                                   destination: base)
                }
            }
            if !cm_loudness_add(meter, scratch, UInt32(count / channels)) { return nil }
        }
        guard reader.status == .completed else { return nil }
        return cm_loudness_integrated(meter)
    }
}

/// CueDeck › Settings › Loudness
struct LoudnessSettings: View {
    @EnvironmentObject var engine: PlaybackEngine

    var body: some View {
        Form {
            Section {
                Toggle("Normalize new cues", isOn: $engine.normalizeByDefault)
                    .help("Whether Normalize is switched on for files you add")
            } footer: {
                Text("This is only the setting new cues start with. Switch Normalize on or off for each cue in the cue list.")
                    .font(.caption).foregroundStyle(.secondary)
            }

            Section {
                LabeledContent("Target loudness") {
                    HStack {
                        TextField("", value: $engine.loudnessTarget, format: .number.precision(.fractionLength(0...1)),
                                  prompt: Text("-14"))
                            .labelsHidden()
                            .textFieldStyle(.roundedBorder)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 64)
                            .help("Type the loudness and press Return (-40 to -5 LUFS)")
                        Text("LUFS").foregroundStyle(.secondary)
                        Stepper("Target loudness", value: $engine.loudnessTarget, in: Loudness.targetRange, step: 1)
                            .labelsHidden()
                            .help("Louder or quieter by 1 LU")
                    }
                }
            } footer: {
                Text("Applies to every cue with Normalize on, also while it plays. CueDeck measures each audio stream of the file once and plays it at this loudness; the file is not changed. Quiet streams are raised by up to \(Int(Loudness.maxBoost)) dB, a limiter catches the peaks. Common values: -14 (online video), -23 (European broadcast).")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .formStyle(.grouped)
    }
}
