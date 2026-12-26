/**
 * Uniform struct layout. The same field list produces the WGSL declaration and
 * the byte offsets used to pack it, so the two cannot drift apart.
 */

export type WgslType = 'f32' | 'u32' | 'vec2f' | 'vec3f' | 'vec4f' | 'mat3x3f' | `array<vec4f, ${number}>`;

export interface Field {
  readonly name: string;
  readonly type: WgslType;
}

/** WGSL alignment and size in bytes. A vec3f aligns to 16 but occupies 12. */
export function alignAndSize(type: WgslType): [align: number, size: number] {
  switch (type) {
    case 'f32':
    case 'u32':
      return [4, 4];
    case 'vec2f':
      return [8, 8];
    case 'vec3f':
      return [16, 12];
    case 'vec4f':
      return [16, 16];
    case 'mat3x3f':
      return [16, 48];
    default: {
      const count = Number(/^array<vec4f, (\d+)>$/.exec(type)?.[1]);
      if (!Number.isInteger(count) || count < 1) throw new Error(`Unsupported uniform type: ${type}`);
      return [16, 16 * count];
    }
  }
}

export interface StructLayout {
  readonly fields: ReadonlyMap<string, { readonly offset: number; readonly type: WgslType }>;
  readonly size: number;
}

const alignUp = (n: number, to: number): number => Math.ceil(n / to) * to;

export function layoutStruct(fields: readonly Field[]): StructLayout {
  const map = new Map<string, { offset: number; type: WgslType }>();
  let cursor = 0;
  for (const { name, type } of fields) {
    if (map.has(name)) throw new Error(`Duplicate uniform field: ${name}`);
    const [align, size] = alignAndSize(type);
    const offset = alignUp(cursor, align);
    map.set(name, { offset, type });
    cursor = offset + size;
  }
  return { fields: map, size: alignUp(cursor, 16) };
}

export function structSource(name: string, fields: readonly Field[]): string {
  const body = fields.map((f) => `  ${f.name}: ${f.type},`).join('\n');
  return `struct ${name} {\n${body}\n}\n`;
}

/** Writes named fields into one ArrayBuffer, ready for queue.writeBuffer. */
export class UniformWriter {
  readonly buffer: ArrayBuffer;
  private readonly f32: Float32Array;
  private readonly u32: Uint32Array;

  constructor(private readonly layout: StructLayout) {
    this.buffer = new ArrayBuffer(layout.size);
    this.f32 = new Float32Array(this.buffer);
    this.u32 = new Uint32Array(this.buffer);
  }

  private at(name: string): { index: number; type: WgslType } {
    const field = this.layout.fields.get(name);
    if (!field) throw new Error(`Unknown uniform field: ${name}`);
    return { index: field.offset / 4, type: field.type };
  }

  /** f32 or u32, whichever the field was declared as. */
  number(name: string, value: number): void {
    const { index, type } = this.at(name);
    if (type === 'u32') this.u32[index] = value;
    else if (type === 'f32') this.f32[index] = value;
    else throw new Error(`${name} is ${type}, not a scalar`);
  }

  vector(name: string, value: readonly number[]): void {
    const { index, type } = this.at(name);
    const expected = type === 'vec2f' ? 2 : type === 'vec3f' ? 3 : type === 'vec4f' ? 4 : 0;
    if (value.length !== expected) throw new Error(`${name} is ${type}, got ${value.length} values`);
    this.f32.set(value, index);
  }

  /** mat3x3f from its three columns, or an array<vec4f, N> from N rows. Each starts on 16 bytes. */
  rows(name: string, rows: readonly (readonly number[])[]): void {
    const { index, type } = this.at(name);
    const expected = alignAndSize(type)[1] / 16;
    if (rows.length !== expected) throw new Error(`${name} is ${type}, got ${rows.length} rows`);
    rows.forEach((row, i) => this.f32.set(row, index + i * 4));
  }
}
