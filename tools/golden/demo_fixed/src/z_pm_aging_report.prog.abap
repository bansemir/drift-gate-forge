REPORT z_pm_aging_report.

DATA gv_count TYPE i.

PARAMETERS p_iwerk TYPE afih-iwerk OBLIGATORY.

START-OF-SELECTION.
  PERFORM update_aging.
  WRITE: / 'Orders updated:', gv_count.

FORM update_aging.
  DATA ls_afih TYPE afih.

  SELECT * FROM afih INTO ls_afih
    WHERE iwerk = p_iwerk.

    ls_afih-priok = '1'.
    UPDATE afih FROM ls_afih.
    gv_count = gv_count + 1.

  ENDSELECT.

  COMMIT WORK.
ENDFORM.
