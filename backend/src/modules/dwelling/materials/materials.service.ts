import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { DwellingInput, DwellingResult } from '../engine/types';
import { MaterialPrice } from '../entities/material-price.entity';
import { Bill, billOfMaterials } from './bill-of-materials';
import {
  PRICE_SOURCES,
  PRICES_READ_ON,
  PricedBill,
  priceBill,
  referencePrice,
} from './prices';

export type Materials = Omit<PricedBill, 'lines'> & {
  lines: (PricedBill['lines'][number] & {
    /** Price the user gave, or null when it is the reference one. */
    own: number | null;
    reference: ReturnType<typeof referencePrice>;
  })[];
  assumptions: Bill['assumptions'];
  pricesReadOn: string;
  priceSources: readonly string[];
};

@Injectable()
export class MaterialsService {
  constructor(
    @InjectRepository(MaterialPrice)
    private readonly prices: Repository<MaterialPrice>,
  ) {}

  async of(
    ownerId: string,
    input: DwellingInput,
    result: DwellingResult,
  ): Promise<Materials> {
    const saved = await this.prices.find({ where: { ownerId } });
    const own = Object.fromEntries(saved.map((p) => [p.code, p.price]));
    const { lines, assumptions } = billOfMaterials(input, result);
    const bill = priceBill(lines, own);
    return {
      ...bill,
      lines: bill.lines.map((line) => ({
        ...line,
        own: own[line.code] ?? null,
        reference: referencePrice(line.code),
      })),
      assumptions,
      pricesReadOn: PRICES_READ_ON,
      priceSources: PRICE_SOURCES,
    };
  }

  /** Without a price, the reference one is used again. */
  async setPrice(
    ownerId: string,
    code: string,
    price: number | null,
  ): Promise<void> {
    if (price === null) await this.prices.delete({ ownerId, code });
    else
      await this.prices.upsert({ ownerId, code, price }, ['ownerId', 'code']);
  }
}
