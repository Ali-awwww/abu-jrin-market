export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      admin_phones: {
        Row: {
          phone: string
        }
        ComputedFields: never
        Insert: {
          phone: string
        }
        Update: {
          phone?: string
        }
        Relationships: []
      }
      products: {
        Row: {
          category: string
          condition: string | null
          description: string | null
          expiry_date: string | null
          id: string
          name: string
          old_price_syp: number | null
          photo_url: string | null
          price_syp: number
          price_usd: number
          shop_id: string
          stock: number
          unit: string
          updated_at: string
          visible: boolean
          is_available: boolean
        }
        ComputedFields: never
        Insert: {
          category?: string
          condition?: string | null
          description?: string | null
          expiry_date?: string | null
          id?: string
          name: string
          old_price_syp?: number | null
          photo_url?: string | null
          price_syp?: number
          price_usd?: number
          shop_id: string
          stock?: number
          unit?: string
          updated_at?: string
          visible?: boolean
          is_available?: boolean
        }
        Update: {
          category?: string
          condition?: string | null
          description?: string | null
          expiry_date?: string | null
          id?: string
          name?: string
          old_price_syp?: number | null
          photo_url?: string | null
          price_syp?: number
          price_usd?: number
          shop_id?: string
          stock?: number
          unit?: string
          updated_at?: string
          visible?: boolean
          is_available?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "products_shop_id_fkey"
            columns: ["shop_id"]
            isOneToOne: false
            referencedRelation: "shops"
            referencedColumns: ["id"]
          },
        ]
      }
      bookings: {
        Row: {
          buyer_id: string | null
          client_key: string | null
          created_at: string
          id: string
          pickup_at: string | null
          pickup_time: string
          product_id: string
          product_name: string
          qty: number
          shop_id: string
          status: string
          unit: string
        }
        ComputedFields: never
        Insert: {
          buyer_id?: string | null
          client_key?: string | null
          created_at?: string
          id?: string
          pickup_at?: string | null
          pickup_time: string
          product_id: string
          product_name: string
          qty: number
          shop_id: string
          status?: string
          unit: string
        }
        Update: {
          buyer_id?: string | null
          client_key?: string | null
          created_at?: string
          id?: string
          pickup_at?: string | null
          pickup_time?: string
          product_id?: string
          product_name?: string
          qty?: number
          shop_id?: string
          status?: string
          unit?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_shop_id_fkey"
            columns: ["shop_id"]
            isOneToOne: false
            referencedRelation: "shops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bookings_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      market_reports: {
        Row: {
          created_at: string
          id: string
          product_id: string | null
          reason: string
          reporter_id: string
          resolved: boolean
          shop_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          product_id?: string | null
          reason: string
          reporter_id: string
          resolved?: boolean
          shop_id: string
        }
        Update: {
          created_at?: string
          id?: string
          product_id?: string | null
          reason?: string
          reporter_id?: string
          resolved?: boolean
          shop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "market_reports_shop_id_fkey"
            columns: ["shop_id"]
            isOneToOne: false
            referencedRelation: "shops"
            referencedColumns: ["id"]
          },
        ]
      }
      product_events: {
        Row: {
          created_at: string
          id: string
          kind: string
          product_id: string
          shop_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          product_id: string
          shop_id: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          product_id?: string
          shop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_events_shop_id_fkey"
            columns: ["shop_id"]
            isOneToOne: false
            referencedRelation: "shops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_events_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_waitlist: {
        Row: {
          buyer_id: string
          created_at: string
          id: string
          product_id: string
          shop_id: string
        }
        ComputedFields: never
        Insert: {
          buyer_id: string
          created_at?: string
          id?: string
          product_id: string
          shop_id: string
        }
        Update: {
          buyer_id?: string
          created_at?: string
          id?: string
          product_id?: string
          shop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_waitlist_shop_id_fkey"
            columns: ["shop_id"]
            isOneToOne: false
            referencedRelation: "shops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_waitlist_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
          phone: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
          phone?: string | null
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
        }
        Relationships: []
      }
      shops: {
        Row: {
          address: string
          announcement: string | null
          close_time: string
          closed_message: string | null
          closed_until: string | null
          created_at: string
          id: string
          is_demo: boolean
          lat: number | null
          lng: number | null
          name: string
          open_time: string
          owner_id: string | null
          owner_name: string
          phone: string
          status: Database["public"]["Enums"]["shop_status"]
          temp_closed: boolean
        }
        ComputedFields: never
        Insert: {
          address?: string
          announcement?: string | null
          close_time?: string
          closed_message?: string | null
          closed_until?: string | null
          created_at?: string
          id?: string
          is_demo?: boolean
          lat?: number | null
          lng?: number | null
          name: string
          open_time?: string
          owner_id?: string | null
          owner_name: string
          phone: string
          status?: Database["public"]["Enums"]["shop_status"]
          temp_closed?: boolean
        }
        Update: {
          address?: string
          announcement?: string | null
          close_time?: string
          closed_message?: string | null
          closed_until?: string | null
          created_at?: string
          id?: string
          is_demo?: boolean
          lat?: number | null
          lng?: number | null
          name?: string
          open_time?: string
          owner_id?: string | null
          owner_name?: string
          phone?: string
          status?: Database["public"]["Enums"]["shop_status"]
          temp_closed?: boolean
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "user"
      shop_status: "pending" | "approved" | "rejected"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
      shop_status: ["pending", "approved", "rejected"],
    },
  },
} as const
