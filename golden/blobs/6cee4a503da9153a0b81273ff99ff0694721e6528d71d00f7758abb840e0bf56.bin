INTERFACE zif_pm_types
  PUBLIC.

  TYPES: BEGIN OF ty_order_key,
           aufnr TYPE aufk-aufnr,
           werks TYPE aufk-werks,
         END OF ty_order_key.

  TYPES ty_order_keys TYPE STANDARD TABLE OF ty_order_key WITH DEFAULT KEY.

  CONSTANTS c_auart_pm01 TYPE aufk-auart VALUE 'PM01'.

  METHODS get_order_key
    IMPORTING iv_aufnr      TYPE aufk-aufnr
    RETURNING VALUE(rs_key) TYPE ty_order_key.

ENDINTERFACE.
