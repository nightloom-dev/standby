#![no_std]
use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct QuakeRegistry;

#[contractimpl]
impl QuakeRegistry {
    pub fn __constructor(_env: Env) {}
}
