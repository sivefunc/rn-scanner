// The model manifest: everything a model needs from the pipeline (input size, color order,
// normalization, output layout, thresholds), with its license and checksum. Model-specific
// constants live only here, so adding a model is a new manifest and file, not new code.

import type { InputSpec } from './types'

/** What a model expects as input: the preprocessing spec plus where the tensor goes. */
export interface ModelInput extends InputSpec {
  /** Name of the input tensor in the model. */
  readonly name: string
  /**
   * Which part of a camera frame the model sees. `full` is the whole frame; `visible-preview` is
   * only the part shown in the preview, so corners the user cannot see are never detected. For a
   * still photo both are the whole image.
   */
  readonly crop: 'full' | 'visible-preview'
}

/** Where a model writes its result. */
export interface ModelOutput {
  /** `heatmap`: one channel per corner, TL, TR, BR, BL, values 0..1. */
  readonly kind: 'heatmap'
  /** Name of the output tensor in the model. */
  readonly name: string
  /** Shape without the batch dimension: 4 channels of height x width. */
  readonly shape: readonly [4, number, number]
}

/** Licensing of a model. Required: a manifest without it is refused. */
export interface ModelLicense {
  /** SPDX identifier of the code that defines and trains the model. */
  readonly code: string
  /** SPDX identifier of the trained weights, the file actually shipped. */
  readonly weights: string
  /** URL where the license of the weights is stated. */
  readonly source: string
}

/** A validated model manifest; see `parseManifest`. */
export interface ModelManifest {
  /** Stable identifier, for example `docaligner-fastvit-t8`. */
  readonly id: string
  /** Version of the manifest and file pair. */
  readonly version: string
  /** File name of the model, in the manifest's folder: a plain name, no path. */
  readonly file: string
  /** SHA-256 of the model file, 64 lowercase hex digits. */
  readonly sha256: string
  /**
   * Where the model file is downloaded from (`bun run model:fetch`), an `https:` URL. The file is
   * never committed; the download is checked against `sha256`.
   */
  readonly url: string
  /** Model format. */
  readonly format: 'onnx'
  /** Licenses of the code and the weights. */
  readonly license: ModelLicense
  /** Datasets the weights were trained on, as published by their authors. */
  readonly trainingData: string
  /** Input tensor and how to produce it. */
  readonly input: ModelInput
  /** Output tensor and how to read it. */
  readonly output: ModelOutput
  /** Decoder parameters. */
  readonly decoder: {
    /** Minimum heatmap peak, 0..1, for a corner to count as found. */
    readonly threshold: number
  }
}

/** A manifest that does not match the format; `field` is the dotted path of the problem. */
export class ManifestError extends Error {
  /** Dotted path of the offending field, for example `license.weights`. */
  readonly field: string

  constructor(field: string, problem: string) {
    super(`rn-scanner: invalid model manifest: ${field} ${problem}`)
    this.name = 'ManifestError'
    this.field = field
  }
}

/**
 * Validates parsed manifest JSON and returns it typed. Unknown fields are dropped.
 *
 * @throws ManifestError naming a missing or invalid field (one per call).
 */
export function parseManifest(json: unknown): ModelManifest {
  const root = object(json, 'manifest')
  const license = object(root.license, 'license')
  const input = object(root.input, 'input')
  const output = object(root.output, 'output')
  const decoder = object(root.decoder, 'decoder')

  const sha256 = string(root.sha256, 'sha256')
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new ManifestError('sha256', 'must be 64 lowercase hex digits')
  }
  const std = triple(input.std, 'input.std')
  if (std.some((v) => v === 0)) throw new ManifestError('input.std', 'must not contain 0')

  const shape = output.shape
  if (!Array.isArray(shape) || shape.length !== 3 || shape[0] !== 4) {
    throw new ManifestError('output.shape', 'must be [4, height, width]')
  }

  const url = string(root.url, 'url')
  if (!URL.canParse(url) || new URL(url).protocol !== 'https:') {
    throw new ManifestError('url', 'must be an https: URL')
  }

  const file = string(root.file, 'file')
  // It is joined to the manifest's folder, so it must not lead out of it.
  if (/[/\\]/.test(file) || file === '.' || file === '..') {
    throw new ManifestError('file', 'must be a file name without a path')
  }
  const scale = number(input.scale, 'input.scale')
  if (!(scale > 0)) throw new ManifestError('input.scale', 'must be positive')
  const pad = number(input.pad, 'input.pad')
  if (!Number.isInteger(pad) || pad < 0 || pad > 255) {
    throw new ManifestError('input.pad', 'must be an integer from 0 to 255')
  }

  const threshold = number(decoder.threshold, 'decoder.threshold')
  if (threshold < 0 || threshold > 1) {
    throw new ManifestError('decoder.threshold', 'must be between 0 and 1')
  }

  return {
    id: string(root.id, 'id'),
    version: string(root.version, 'version'),
    file,
    sha256,
    url,
    format: oneOf(root.format, 'format', ['onnx']),
    license: {
      code: string(license.code, 'license.code'),
      weights: string(license.weights, 'license.weights'),
      source: string(license.source, 'license.source'),
    },
    trainingData: string(root.trainingData, 'trainingData'),
    input: {
      name: string(input.name, 'input.name'),
      width: size(input.width, 'input.width'),
      height: size(input.height, 'input.height'),
      layout: oneOf(input.layout, 'input.layout', ['NCHW', 'NHWC']),
      channels: oneOf(input.channels, 'input.channels', ['RGB', 'BGR']),
      scale,
      mean: triple(input.mean, 'input.mean'),
      std,
      resize: oneOf(input.resize, 'input.resize', ['stretch', 'letterbox']),
      pad,
      crop: oneOf(input.crop, 'input.crop', ['full', 'visible-preview']),
    },
    output: {
      kind: oneOf(output.kind, 'output.kind', ['heatmap']),
      name: string(output.name, 'output.name'),
      shape: [4, size(shape[1], 'output.shape[1]'), size(shape[2], 'output.shape[2]')],
    },
    decoder: { threshold },
  }
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ManifestError(field, value === undefined ? 'is missing' : 'must be an object')
  }
  return value as Record<string, unknown>
}

function string(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new ManifestError(
      field,
      value === undefined ? 'is missing' : 'must be a non-empty string',
    )
  }
  return value
}

function number(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ManifestError(field, value === undefined ? 'is missing' : 'must be a finite number')
  }
  return value
}

function size(value: unknown, field: string): number {
  const n = number(value, field)
  if (!Number.isInteger(n) || n <= 0) throw new ManifestError(field, 'must be a positive integer')
  return n
}

function triple(value: unknown, field: string): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new ManifestError(field, value === undefined ? 'is missing' : 'must be 3 numbers')
  }
  return [
    number(value[0], `${field}[0]`),
    number(value[1], `${field}[1]`),
    number(value[2], `${field}[2]`),
  ]
}

function oneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) {
    const expected = allowed.map((a) => `'${a}'`).join(' or ')
    throw new ManifestError(field, value === undefined ? 'is missing' : `must be ${expected}`)
  }
  return value as T
}
