import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  Max,
  Min,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

// Amounts travel as strings ("124500.00", "₹1,24,500") so JSON floats never touch money.
// A plain JSON number is accepted too and turned into a string before parsing.
const toStr = ({ value }: { value: unknown }) => (typeof value === 'number' ? String(value) : value);

export class LineItemDto {
  @IsOptional() @IsString() @MaxLength(64) sku?: string | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @Transform(toStr) @IsString() @MaxLength(32) quantity?: string | null;
  @IsOptional() @Transform(toStr) @IsString() @MaxLength(32) unitPrice?: string | null;
  @IsOptional() @Transform(toStr) @IsString() @MaxLength(32) lineTotal?: string | null;
}

/** Full replacement of a DRAFT/REJECTED PO's editable contents (the review form). */
export class UpdatePoDto {
  @IsOptional() @IsString() @MaxLength(64) poNumber?: string | null;
  @IsOptional() @IsString() @MaxLength(32) poDate?: string | null;
  @IsOptional() @IsString() @MaxLength(200) vendorName?: string | null;
  @IsOptional() @Transform(toStr) @IsString() @MaxLength(32) documentTotal?: string | null;

  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => LineItemDto)
  lineItems!: LineItemDto[];
}

export class CreateUploadDto {
  @IsString() @MaxLength(255) fileName!: string;
}

export class CreatePoDto {
  /** The path returned by POST /api/pos/upload-url — must be inside the caller's own folder. */
  @IsString()
  @Matches(/^uploads\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/, { message: 'filePath is not a valid upload path' })
  filePath!: string;

  @IsString() @MaxLength(255) fileName!: string;
}

/** One word recognised by OCR in the browser, in PDF points (origin top-left). */
export class OcrWordDto {
  @IsString() @MaxLength(100) text!: string;
  @IsNumber() @Min(0) @Max(5000) x!: number;
  @IsNumber() @Min(0) @Max(5000) y!: number;
  @IsNumber() @Min(0) @Max(5000) w!: number;
  @IsNumber() @Min(0) @Max(5000) h!: number;
  @IsNumber() @Min(0) @Max(100) conf!: number;
}

export class OcrPageDto {
  @IsNumber() @Min(1) @Max(5000) width!: number;
  @IsNumber() @Min(1) @Max(5000) height!: number;

  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => OcrWordDto)
  words!: OcrWordDto[];
}

export class ApplyOcrDto {
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => OcrPageDto)
  pages!: OcrPageDto[];
}

export class RejectDto {
  @IsString() @MaxLength(1000) reason!: string;
}

export class ListQueryDto {
  @IsOptional() @IsIn(['mine', 'review']) scope?: 'mine' | 'review';
  @IsOptional() @IsIn(['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED']) status?: string;
}
