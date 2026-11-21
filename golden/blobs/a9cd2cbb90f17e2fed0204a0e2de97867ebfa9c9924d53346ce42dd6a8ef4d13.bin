FUNCTION z_pm_get_equipment.
*"----------------------------------------------------------------------
*"*"Local Interface:
*"  IMPORTING
*"     REFERENCE(IV_EQUNR) TYPE  EQUI-EQUNR
*"     REFERENCE(IV_PLANT) TYPE  IWERK OPTIONAL
*"  EXPORTING
*"     REFERENCE(ES_EQUI) TYPE  EQUI
*"  EXCEPTIONS
*"      NOT_FOUND
*"----------------------------------------------------------------------

  CLEAR es_equi.

  SELECT SINGLE * FROM equi INTO es_equi
    WHERE equnr = iv_equnr.

  IF sy-subrc <> 0.
    RAISE not_found.
  ENDIF.

ENDFUNCTION.
