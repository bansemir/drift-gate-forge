CLASS zcl_pm_authcheck DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    CLASS-METHODS is_release_allowed
      IMPORTING iv_auart          TYPE aufk-auart
      RETURNING VALUE(rv_allowed) TYPE abap_bool.
ENDCLASS.


CLASS zcl_pm_authcheck IMPLEMENTATION.

  METHOD is_release_allowed.
    rv_allowed = abap_false.

    AUTHORITY-CHECK OBJECT 'I_AUART'
      ID 'AUART' FIELD iv_auart
      ID 'ACTVT' FIELD '02'.

    IF sy-subrc <> 0.
      RETURN.
    ENDIF.

    rv_allowed = abap_true.
  ENDMETHOD.

ENDCLASS.
