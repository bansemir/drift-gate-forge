CLASS zcl_pm_lock_mgr DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    METHODS lock_order
      IMPORTING iv_aufnr         TYPE aufk-aufnr
      RETURNING VALUE(rv_locked) TYPE abap_bool.

    METHODS unlock_order
      IMPORTING iv_aufnr TYPE aufk-aufnr.
ENDCLASS.


CLASS zcl_pm_lock_mgr IMPLEMENTATION.

  METHOD lock_order.
    rv_locked = abap_true.
  ENDMETHOD.

  METHOD unlock_order.
    CALL FUNCTION 'DEQUEUE_EZPMLOCK'
      EXPORTING
        mode_aufk = 'E'
        aufnr     = iv_aufnr.
  ENDMETHOD.

ENDCLASS.
