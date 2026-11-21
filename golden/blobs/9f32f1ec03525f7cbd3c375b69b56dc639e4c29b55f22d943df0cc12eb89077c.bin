CLASS zcl_pm_cost_calc DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    TYPES ty_costs TYPE STANDARD TABLE OF cosp WITH DEFAULT KEY.

    METHODS collect_costs
      IMPORTING iv_objnr        TYPE cosp-objnr
      RETURNING VALUE(rv_total) TYPE cosp-wtg001.
ENDCLASS.


CLASS zcl_pm_cost_calc IMPLEMENTATION.

  METHOD collect_costs.
    DATA lt_costs TYPE ty_costs.
    DATA ls_cost  TYPE cosp.

    SELECT objnr, kstar, wtg001
      FROM cosp
      INTO TABLE @lt_costs
      WHERE objnr = @iv_objnr.

    LOOP AT lt_costs INTO ls_cost.
      rv_total = rv_total + ls_cost-wtg001.
    ENDLOOP.
  ENDMETHOD.

ENDCLASS.
