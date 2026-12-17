// Product related types
export interface Color {
  name: string;
  value: string;
  selected?: boolean;
}

export interface SizeOption {
  name: string;
  price: number;
}

export interface ProductVariant {
  sku?: string;
  size?: string;
  color?: {
    name?: string;
    value?: string;
  };
  price?: number;
  originalPrice?: number;
  stockQuantity?: number;
  reservedQuantity?: number;
  inStock?: boolean;
  images?: string[];
  isActive?: boolean;
}

export interface Specifications {
  [key: string]: string;
}

export interface Product {
  // MongoDB document id; backend may return both `_id` and `id` as strings
  _id?: string;
  id?: string;
  slug?: string;
  name: string;
  price: number;
  originalPrice?: number;
  description: string;
  category: string;
  categoryId: string;
  images: string[];
  colors: Color[];
  sizes: SizeOption[];
  variants?: ProductVariant[];
  hasVariants?: boolean;
  inStock: boolean;
  stockQuantity?: number;
  reservedQuantity?: number;
  trackInventory?: boolean;
  lowStockThreshold?: number;
  allowBackorder?: boolean;
  rating: number;
  reviews: number;
  specifications: Specifications;
  bestseller: boolean;
  hotDeal: boolean;
  onSale?: boolean;
  dealText?: string;
}

export interface Category {
  id: string;
  name: string;
  description: string;
}

export interface ProductsData {
  categories: Category[];
  products: Product[];
}
