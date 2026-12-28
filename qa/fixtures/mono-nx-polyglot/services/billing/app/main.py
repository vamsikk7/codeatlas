from fastapi import FastAPI, HTTPException

app = FastAPI()
INVOICES: dict[str, dict] = {}


@app.get("/invoices/{invoice_id}")
def get_invoice(invoice_id: str):
    invoice = INVOICES.get(invoice_id)
    if invoice is None:
        raise HTTPException(status_code=404)
    return invoice


@app.post("/invoices")
def create_invoice(payload: dict):
    invoice_id = str(len(INVOICES) + 1)
    INVOICES[invoice_id] = payload
    return {"id": invoice_id}
