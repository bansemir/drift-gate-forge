CLASS zcl_pm_notif DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC.

  PUBLIC SECTION.
    TYPES ty_notifs TYPE STANDARD TABLE OF qmel WITH DEFAULT KEY.

    METHODS list_notifications
      IMPORTING iv_qmart         TYPE qmel-qmart
      RETURNING VALUE(rt_notifs) TYPE ty_notifs.
ENDCLASS.


CLASS zcl_pm_notif IMPLEMENTATION.

  METHOD list_notifications.
    DATA lt_notifs TYPE ty_notifs.

    SELECT qmnum, qmart, qmtxt, erdat
      FROM qmel
      INTO TABLE @lt_notifs
      WHERE qmart = @iv_qmart
      ORDER BY qmnum.

    rt_notifs = lt_notifs.
  ENDMETHOD.

ENDCLASS.
