CLASS zcl_pm_auth DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    METHODS check_notification_access
      IMPORTING iv_qmart          TYPE qmel-qmart
      RETURNING VALUE(rv_allowed) TYPE abap_bool.
ENDCLASS.


CLASS zcl_pm_auth IMPLEMENTATION.

  METHOD check_notification_access.
    rv_allowed = abap_false.

    AUTHORITY-CHECK OBJECT 'I_QMEL'
      ID 'QMART' FIELD iv_qmart
      ID 'ACTVT' FIELD '03'.

    IF sy-subrc <> 0.
      RETURN.
    ENDIF.

    rv_allowed = abap_true.
  ENDMETHOD.

ENDCLASS.
