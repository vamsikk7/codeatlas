from fastapi import FastAPI

app = FastAPI()


@app.get("/invoices")
def list_invoices():
    return []


@app.post("/invoices")
def create_invoice(invoice: dict):
    return invoice
