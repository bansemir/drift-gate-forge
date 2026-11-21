CLASS zcl_pm_order_mgr DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    TYPES ty_orders TYPE STANDARD TABLE OF aufk WITH DEFAULT KEY.

    METHODS read_orders
      IMPORTING iv_auart         TYPE aufk-auart
                iv_werks         TYPE aufk-werks
      RETURNING VALUE(rt_orders) TYPE ty_orders.
ENDCLASS.


CLASS zcl_pm_order_mgr IMPLEMENTATION.

  METHOD read_orders.
    DATA lt_orders TYPE ty_orders.

    SELECT aufnr, auart, werks, objnr
      FROM aufk
      INTO TABLE @lt_orders
      WHERE auart = @iv_auart
        AND werks = @iv_werks
        AND autyp = '30'.

    rt_orders = lt_orders.
  ENDMETHOD.

ENDCLASS.
