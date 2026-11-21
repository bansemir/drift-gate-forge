CLASS zcl_pm_util DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    METHODS release_order
      IMPORTING iv_aufnr       TYPE aufk-aufnr
                iv_auart       TYPE aufk-auart
      RETURNING VALUE(rv_done) TYPE abap_bool.
ENDCLASS.


CLASS zcl_pm_util IMPLEMENTATION.

  METHOD release_order.
    rv_done = abap_false.

    IF zcl_pm_authcheck=>is_release_allowed( iv_auart ) = abap_false.
      RETURN.
    ENDIF.

    UPDATE aufk SET idat2 = sy-datum WHERE aufnr = iv_aufnr.

    rv_done = abap_true.
  ENDMETHOD.

ENDCLASS.
