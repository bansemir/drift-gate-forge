CLASS zcl_pm_clean DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    TYPES ty_orders TYPE STANDARD TABLE OF aufk WITH DEFAULT KEY.

    METHODS count_orders
      IMPORTING iv_auart        TYPE aufk-auart
      RETURNING VALUE(rv_count) TYPE i.
ENDCLASS.


CLASS zcl_pm_clean IMPLEMENTATION.

  METHOD count_orders.
    DATA lt_orders TYPE ty_orders.

    SELECT aufnr, auart, werks
      FROM aufk
      INTO TABLE @lt_orders
      WHERE auart = @iv_auart
      ORDER BY aufnr.

    rv_count = lines( lt_orders ).

    IF rv_count = 0.
      RETURN.
    ENDIF.
  ENDMETHOD.

ENDCLASS.
