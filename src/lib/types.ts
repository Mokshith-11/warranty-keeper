/** A date with no time, always YYYY-MM-DD in the person's own calendar. */
export type Day = string

export interface BillFile {
  id: string
  /** The picture shown in the app. For a PDF this is its first page. */
  image: Blob
  /** The PDF exactly as it was added, when the bill came as a PDF. */
  original?: Blob
  name: string
}

export type ClaimKind = 'service' | 'bill-copy'

export interface ClaimRecord {
  id: string
  kind: ClaimKind
  sentOn: Day
  text: string
}

export interface Item {
  id: string
  product: string
  shop: string
  boughtOn: Day | ''
  /** Rupees, or null when the price isn't known. */
  price: number | null
  invoiceNo: string
  serialNo: string
  /** 0 means the length isn't known yet. */
  warrantyMonths: number
  supportEmail: string
  supportPhone: string
  notes: string
  billId: string | null
  claims: ClaimRecord[]
  createdAt: number
  /** When it was last saved here (milliseconds). Items from before version 1.0 have none. */
  changedAt?: number
}

/** The moment an item last changed. The newer copy wins when a backup is restored. */
export const stampOf = (item: Item) => item.changedAt ?? item.createdAt

/** A half-filled "Add a bill" form, kept in case the phone closes the app. */
export interface Unfinished {
  draft: ItemDraft
  priceText: string
  bill?: BillFile
}

export type ItemDraft = Omit<Item, 'id' | 'claims' | 'createdAt' | 'billId'>

export const emptyDraft: ItemDraft = {
  product: '',
  shop: '',
  boughtOn: '',
  price: null,
  invoiceNo: '',
  serialNo: '',
  warrantyMonths: 0,
  supportEmail: '',
  supportPhone: '',
  notes: '',
}
